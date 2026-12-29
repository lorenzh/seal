import { drawPreview } from './preview.ts';
import { StoredFiles } from './stored-files.ts';

/** STL files. `Library` knows which of them the user sees. The others belong to calibrations. */
export class Models extends StoredFiles {
  private readonly previews = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();

  constructor(dir: string) {
    super(dir, 'model', ['.stl']);
  }

  override async remove(id: string): Promise<void> {
    this.previews.delete(id);
    await super.remove(id);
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
