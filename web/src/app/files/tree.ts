import type { Folder, LibraryFile } from '../api/types';

/** The folder and all folders in it. */
export function idsWithin(folders: Folder[], id: string): string[] {
  const inside = folders.filter(({ parentId }) => parentId === id);
  return [id, ...inside.flatMap((folder) => idsWithin(folders, folder.id))];
}

export function filesWithin(folders: Folder[], files: LibraryFile[], id: string): LibraryFile[] {
  const ids = new Set<string | null>(idsWithin(folders, id));
  return files.filter(({ folderId }) => ids.has(folderId));
}

export function isMarkdown(name: string): boolean {
  return /\.(md|markdown)$/i.test(name);
}

/** The name without its type, which the server keeps anyway. */
export function fileTitle(name: string): string {
  return name.replace(/\.\w+$/, '');
}

export function countOf(count: number, what: string): string {
  return `${count} ${what}${count === 1 ? '' : 's'}`;
}
