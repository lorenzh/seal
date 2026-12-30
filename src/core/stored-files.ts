import { mkdir, readdir, rename, rm } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { RequestError } from './request-error.ts';

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export type StoredFile = { id: string; name: string; bytes: number };

/** Uploaded files of one kind on the disk, one directory per upload. */
export class StoredFiles {
  constructor(
    private readonly dir: string,
    /** What they are, for messages. */
    private readonly what: string,
    private readonly extensions: string[],
  ) {}

  accepts(name: string): boolean {
    return this.extensions.includes(extname(name).toLowerCase());
  }

  async add(name: string, content: Response | Uint8Array<ArrayBuffer>): Promise<StoredFile> {
    const safeName = fileName(name);
    if (!this.accepts(safeName)) {
      throw new RequestError(
        `The ${this.what} needs a file name that ends in ${this.extensions.join(' or ')}`,
      );
    }
    const id = crypto.randomUUID();
    const fileDir = join(this.dir, id);
    try {
      await mkdir(fileDir, { recursive: true });
      const file = join(fileDir, safeName);
      const bytes =
        content instanceof Response
          ? await Bun.write(file, content)
          : await Bun.write(file, content);
      if (bytes === 0) throw new RequestError('The uploaded file is empty');
      return { id, name: safeName, bytes };
    } catch (error) {
      await rm(fileDir, { recursive: true, force: true });
      throw error;
    }
  }

  /** Returns the path of an uploaded file. */
  async file(id: string): Promise<string> {
    const files = ID.test(id) ? await readdir(join(this.dir, id)).catch(() => []) : [];
    if (!files[0]) {
      throw new RequestError(`There is no ${this.what} with the id "${id}". Upload it first`);
    }
    return join(this.dir, id, files[0]);
  }

  /** Puts new content into a file. Whoever reads it now gets all of the old or all of the new one. */
  async replace(id: string, content: Uint8Array<ArrayBuffer>): Promise<number> {
    const file = await this.file(id);
    if (content.byteLength === 0) throw new RequestError('The new content is empty');
    // Next to the directories, because a directory holds exactly one file.
    const next = join(this.dir, `${crypto.randomUUID()}.new`);
    try {
      await Bun.write(next, content);
      await rename(next, file);
    } catch (error) {
      await rm(next, { force: true });
      throw error;
    }
    return content.byteLength;
  }

  async remove(id: string): Promise<void> {
    if (!ID.test(id)) return;
    await rm(join(this.dir, id), { recursive: true, force: true });
  }
}

/** The name ends up in the G-code and in file names. */
export function fileName(name: string): string {
  const safeName = basename(name)
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}._ -]/gu, '_');
  if (!/^[^.].*\.\w+$/.test(safeName) || Buffer.byteLength(safeName) > 200) {
    throw new RequestError(
      'The file needs a name with an ending like .stl, and not a very long one',
    );
  }
  return safeName;
}
