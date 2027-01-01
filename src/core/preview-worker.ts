import { drawPreview } from './preview.ts';
import { RequestError } from './request-error.ts';

declare const self: Worker;

/** `refused` is why a model cannot be drawn. */
export type Drawn = { picture: Uint8Array<ArrayBuffer> } | { refused: string };

self.onmessage = async ({ data: path }: MessageEvent<string>) => {
  try {
    self.postMessage({ picture: drawPreview(await Bun.file(path).bytes()) } satisfies Drawn);
  } catch (error) {
    if (!(error instanceof RequestError)) throw error;
    self.postMessage({ refused: error.message } satisfies Drawn);
  }
};
