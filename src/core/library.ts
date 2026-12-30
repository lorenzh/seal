import { basename, extname } from 'node:path';
import { asc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/database.ts';
import { files, folders } from '../db/schema.ts';
import type { Audit } from './audit.ts';
import type { Models } from './models.ts';
import { RequestError } from './request-error.ts';
import { fileName, StoredFiles } from './stored-files.ts';

const LONGEST_NAME = 60;
/** More text than that does not help an agent. */
const LONGEST_TEXT = 100_000;

/** A project, or a folder inside of one. */
export type Folder = {
  id: string;
  name: string;
  parentId: string | null;
  /** With the folders around it, like "Lamp / Feet". */
  path: string;
};

export type LibraryFile = {
  id: string;
  name: string;
  kind: 'model' | 'document';
  /** Null when it is in no project. */
  folderId: string | null;
  bytes: number;
  addedAt: string;
};

/** The models and documents of the user, in projects and folders. */
export class Library {
  constructor(
    private readonly db: Db,
    private readonly models: Models,
    private readonly documents: Documents,
    private readonly audit: Audit,
  ) {}

  /** All projects and folders by their path, and all files by their name. */
  list(): { folders: Folder[]; files: LibraryFile[] } {
    return {
      folders: this.folders(),
      files: this.db
        .select()
        .from(files)
        .orderBy(asc(files.addedAt))
        .all()
        .sort((a, b) => byName(a.name, b.name)),
    };
  }

  /** The files of one folder, or with a part of the name. */
  find({ folderId, search = '', limit }: { folderId?: string; search?: string; limit: number }) {
    if (folderId) this.folder(folderId);
    const wanted = search.toLowerCase();
    const { folders, files } = this.list();
    const paths = new Map(folders.map(({ id, path }) => [id, path]));
    const found = files.filter(
      (file) =>
        (folderId === undefined || file.folderId === folderId) &&
        file.name.toLowerCase().includes(wanted),
    );
    return {
      folders,
      total: found.length,
      files: found
        .slice(0, limit)
        .map((file) => ({ ...file, folder: paths.get(file.folderId ?? '') ?? null })),
    };
  }

  get(id: string): LibraryFile {
    const file = this.db.select().from(files).where(eq(files.id, id)).get();
    if (!file) throw new RequestError(`There is no file with the id "${id}"`);
    return file;
  }

  has(id: string): boolean {
    return this.db.select().from(files).where(eq(files.id, id)).get() !== undefined;
  }

  /** The name of a model, also of one that is not in the library. */
  async modelName(id: string): Promise<string> {
    const stored = basename(await this.models.file(id));
    return this.db.select().from(files).where(eq(files.id, id)).get()?.name ?? stored;
  }

  /** Where the content is on the disk. */
  path(id: string): Promise<string> {
    return this.store(this.get(id).kind).file(id);
  }

  /** The content of a Markdown document, or nothing for other files. */
  async text(id: string): Promise<{ text: string; cut?: true } | undefined> {
    if (!isMarkdown(this.get(id).name)) return undefined;
    const text = await Bun.file(await this.path(id)).text();
    if (text.length <= LONGEST_TEXT) return { text };
    return { text: text.slice(0, LONGEST_TEXT), cut: true };
  }

  async add(
    name: string,
    content: Response | Uint8Array<ArrayBuffer>,
    folderId: string | null = null,
  ): Promise<LibraryFile> {
    if (folderId !== null) this.folder(folderId);
    const kind = kindOf(name, this.models, this.documents);
    const stored = await this.store(kind).add(name, content);
    try {
      const file = { ...stored, kind, folderId, addedAt: new Date().toISOString() };
      this.db.insert(files).values(file).run();
      this.audit.add('file-added', file.name);
      return file;
    } catch (error) {
      // The folder may be gone by the end of a long upload.
      await this.store(kind).remove(stored.id);
      throw error;
    }
  }

  /** Replaces the text of a Markdown document. The old text is gone. */
  async rewrite(id: string, text: string): Promise<LibraryFile> {
    const file = this.get(id);
    if (!isMarkdown(file.name))
      throw new RequestError('Only the text of a Markdown document changes');
    const bytes = await this.documents.replace(id, new TextEncoder().encode(text));
    this.db.update(files).set({ bytes }).where(eq(files.id, id)).run();
    this.audit.add('file-changed', file.name);
    return { ...file, bytes };
  }

  /** Renames a file. It keeps its type. */
  rename(id: string, name: string): LibraryFile {
    const file = this.get(id);
    const ending = extname(file.name);
    const wanted = name.trim();
    const hasEnding = extname(wanted).toLowerCase() === ending.toLowerCase();
    const next = fileName(hasEnding ? wanted : `${wanted}${ending}`);
    if (next === file.name) return file;
    this.db.update(files).set({ name: next }).where(eq(files.id, id)).run();
    this.audit.add('file-renamed', `${file.name} to ${next}`);
    return { ...file, name: next };
  }

  /** Puts files into a folder, or into none. All of them or none. */
  move(ids: string[], folderId: string | null): LibraryFile[] {
    const place = folderId === null ? 'no project' : this.pathOf(this.folder(folderId));
    const moving = [...new Set(ids)]
      .map((id) => this.get(id))
      .filter((file) => file.folderId !== folderId);
    this.db.transaction((tx) => {
      for (const { id } of moving) {
        tx.update(files).set({ folderId }).where(eq(files.id, id)).run();
      }
    });
    for (const { name } of moving) this.audit.add('file-moved', `${name} to ${place}`);
    return [...new Set(ids)].map((id) => this.get(id));
  }

  addFolder(name: string, parentId: string | null = null): Folder {
    if (parentId !== null) this.folder(parentId);
    const row = { id: crypto.randomUUID(), name: this.freeName(name, parentId), parentId };
    this.db.insert(folders).values(row).run();
    const folder = { ...row, path: this.pathOf(row) };
    this.audit.add('folder-added', folder.path);
    return folder;
  }

  /** Renames a project or folder, or moves it with everything in it. */
  changeFolder(id: string, change: { name?: string; parentId?: string | null }): Folder {
    const before = this.folder(id);
    const { name = before.name, parentId = before.parentId } = change;
    if (parentId !== null) {
      this.folder(parentId);
      if (this.idsWithin(id).includes(parentId)) {
        throw new RequestError('A folder cannot go into itself');
      }
    }
    const row = { id, name: this.freeName(name, parentId, id), parentId };
    const folder = { ...row, path: this.pathOf(row) };
    if (row.name === before.name && row.parentId === before.parentId) return folder;
    this.db.update(folders).set(row).where(eq(folders.id, id)).run();
    this.audit.add('folder-changed', `${this.pathOf(before)} to ${folder.path}`);
    return folder;
  }

  /** Takes a file out of the library. `Cleanup` decides about its content. */
  remove(id: string): LibraryFile {
    const file = this.get(id);
    this.db.delete(files).where(eq(files.id, id)).run();
    return file;
  }

  /** Takes a folder out with everything in it, and returns the files that were there. */
  removeFolder(id: string): { path: string; files: LibraryFile[] } {
    const path = this.pathOf(this.folder(id));
    const ids = this.idsWithin(id);
    const inside = this.db.select().from(files).where(inArray(files.folderId, ids)).all();
    this.db.transaction((tx) => {
      tx.delete(files).where(inArray(files.folderId, ids)).run();
      // The folders in it go with it.
      tx.delete(folders).where(eq(folders.id, id)).run();
    });
    return { path, files: inside };
  }

  private store(kind: LibraryFile['kind']): StoredFiles {
    return kind === 'model' ? this.models : this.documents;
  }

  private folders(): Folder[] {
    return this.db
      .select()
      .from(folders)
      .all()
      .map((folder) => ({ ...folder, path: this.pathOf(folder) }))
      .sort((a, b) => byName(a.path, b.path));
  }

  private folder(id: string) {
    const folder = this.db.select().from(folders).where(eq(folders.id, id)).get();
    if (!folder) throw new RequestError(`There is no folder with the id "${id}"`);
    return folder;
  }

  private pathOf(folder: { name: string; parentId: string | null }): string {
    if (folder.parentId === null) return folder.name;
    return `${this.pathOf(this.folder(folder.parentId))} / ${folder.name}`;
  }

  /** The folder itself and all folders in it. */
  private idsWithin(id: string): string[] {
    const inside = this.db.select().from(folders).where(eq(folders.parentId, id)).all();
    return [id, ...inside.flatMap((folder) => this.idsWithin(folder.id))];
  }

  /** Two folders of the same name next to each other would only confuse. */
  private freeName(name: string, parentId: string | null, own?: string): string {
    const wanted = name.trim().normalize('NFC');
    if (!wanted) throw new RequestError('Give the folder a name');
    if (wanted.length > LONGEST_NAME) throw new RequestError('This name is too long');
    if (/[/\p{Cc}]/u.test(wanted)) throw new RequestError('A folder name has no slash');
    const taken = this.db
      .select()
      .from(folders)
      .all()
      .some(
        (folder) =>
          folder.id !== own &&
          folder.parentId === parentId &&
          folder.name.toLowerCase() === wanted.toLowerCase(),
      );
    if (taken) throw new RequestError(`There is already a folder "${wanted}" here`);
    return wanted;
  }
}

/** PDF and Markdown files, like instructions for a project. */
export class Documents extends StoredFiles {
  constructor(dir: string) {
    super(dir, 'document', ['.pdf', '.md', '.markdown']);
  }
}

export function isMarkdown(name: string): boolean {
  return /\.(md|markdown)$/i.test(name);
}

function kindOf(name: string, models: Models, documents: Documents): LibraryFile['kind'] {
  if (models.accepts(name)) return 'model';
  if (documents.accepts(name)) return 'document';
  throw new RequestError(
    'Only STL, PDF and Markdown files, with a name that ends in .stl, .pdf or .md',
  );
}

function byName(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
}
