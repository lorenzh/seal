import type { Drawn } from './preview-worker.ts';
import { RequestError } from './request-error.ts';
import { StoredFiles } from './stored-files.ts';

/** A large model takes a second. Only one that was made for it takes longer than this. */
const DRAW_MS = 10_000;
/** Reading a model takes several times its size in memory. */
const LARGEST_BYTES = 100 * 1024 * 1024;

/** Trying again would only cost the same time again. */
class TooComplexError extends RequestError {}

/** STL files. `Library` knows which of them the user sees. The others belong to calibrations. */
export class Models extends StoredFiles {
  private readonly previews = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();
  private lastDrawing: Promise<unknown> = Promise.resolve();

  constructor(
    dir: string,
    private readonly drawMs = DRAW_MS,
  ) {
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
    const drawn = this.file(id).then((path) => this.drawInTurn(path));
    this.previews.set(id, drawn);
    drawn.catch((error) => {
      if (!(error instanceof TooComplexError)) this.previews.delete(id);
    });
    return drawn;
  }

  /** One after the other, so that a page full of models does not take all memory. */
  private drawInTurn(path: string): Promise<Uint8Array<ArrayBuffer>> {
    const drawn = this.lastDrawing.then(() => draw(path, this.drawMs));
    this.lastDrawing = drawn.catch(() => undefined);
    return drawn;
  }
}

/**
 * Draws in a worker. The server has to answer meanwhile and turn heaters off in time, whatever is in the
 * file.
 */
async function draw(path: string, drawMs: number): Promise<Uint8Array<ArrayBuffer>> {
  if (Bun.file(path).size > LARGEST_BYTES) {
    throw new TooComplexError('The model is too large for a preview');
  }
  const { promise, resolve, reject } = Promise.withResolvers<Drawn>();
  const worker = new Worker(new URL('./preview-worker.ts', import.meta.url));
  const timer = setTimeout(
    () => reject(new TooComplexError('The model is too complex for a preview')),
    drawMs,
  );
  worker.onmessage = ({ data }: MessageEvent<Drawn>) => resolve(data);
  worker.onerror = ({ message }) => reject(new Error(`Drawing a preview failed: ${message}`));
  try {
    worker.postMessage(path);
    const drawn = await promise;
    if ('refused' in drawn) throw new RequestError(drawn.refused);
    return drawn.picture;
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}
