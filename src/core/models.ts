import { mkdir, readdir, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { drawPreview } from './preview.ts';
import { RequestError } from './request-error.ts';

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Uploaded STL files, one directory per upload. */
export class Models {
  private readonly previews = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();

  constructor(private readonly dir: string) {}

  async add(
    name: string,
    content: Response | Uint8Array<ArrayBuffer>,
  ): Promise<{ id: string; name: string }> {
    // The name ends up in the G-code and in file names.
    const safeName = basename(name).replace(/[^\p{L}\p{N}._ -]/gu, '_');
    if (!/^[^.].*\.stl$/i.test(safeName) || Buffer.byteLength(safeName) > 200) {
      throw new RequestError('The model needs a file name that ends in .stl');
    }

    const id = crypto.randomUUID();
    const modelDir = join(this.dir, id);
    try {
      await mkdir(modelDir, { recursive: true });
      const file = join(modelDir, safeName);
      const size =
        content instanceof Response
          ? await Bun.write(file, content)
          : await Bun.write(file, content);
      if (size === 0) throw new RequestError('The uploaded file is empty');
    } catch (error) {
      await rm(modelDir, { recursive: true, force: true });
      throw error;
    }
    return { id, name: safeName };
  }

  /** Returns the path of an uploaded model. */
  async file(id: string): Promise<string> {
    const files = ID.test(id) ? await readdir(join(this.dir, id)).catch(() => []) : [];
    if (!files[0]) throw new RequestError(`There is no model with the id "${id}". Upload it first`);
    return join(this.dir, id, files[0]);
  }

  async remove(id: string): Promise<void> {
    if (!ID.test(id)) return;
    this.previews.delete(id);
    await rm(join(this.dir, id), { recursive: true, force: true });
  }

  /** A small PNG of the model in shades of grey. A model never changes, so it is drawn once. */
  preview(id: string): Promise<Uint8Array<ArrayBuffer>> {
    const known = this.previews.get(id);
    if (known) return known;
    const drawn = this.file(id).then(async (path) => drawPreview(await Bun.file(path).bytes()));
    this.previews.set(id, drawn);
    drawn.catch(() => this.previews.delete(id));
    return drawn;
  }
}
