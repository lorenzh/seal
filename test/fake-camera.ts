import { encode } from 'jpeg-js';

const encoder = new TextEncoder();

/** A picture of one shade of gray. */
export function grayPhoto(gray: number, width = 640, height = 480): Uint8Array<ArrayBuffer> {
  return new Uint8Array(
    encode({ data: Buffer.alloc(width * height * 4, gray), width, height }, 90).data,
  );
}

type Mode = 'jpeg' | 'stream' | 'stream without lengths' | 'page' | 'redirect' | 'silent' | 'huge';

/** Stands in for a webcam in the network, and for everything else that can be at its address. */
export class FakeCamera {
  mode: Mode = 'jpeg';
  login: string | undefined;
  readonly headers: Headers[] = [];
  /** Viewers of a stream that did not hang up. */
  watching = 0;

  private readonly http = Bun.serve({
    port: 0,
    idleTimeout: 0,
    fetch: (request) => this.answer(request),
  });

  constructor(readonly photo = grayPhoto(90)) {}

  get url(): string {
    return `http://localhost:${this.http.port}/shot?token=in-the-query`;
  }

  stop(): void {
    this.http.stop(true);
  }

  private answer(request: Request): Response | Promise<Response> {
    this.headers.push(request.headers);
    if (this.login && request.headers.get('Authorization') !== `Basic ${btoa(this.login)}`) {
      return new Response('no', { status: 401 });
    }
    if (this.mode === 'jpeg') return new Response(this.photo);
    if (this.mode === 'page') return new Response('<script>alert(1)</script>');
    if (this.mode === 'redirect') return Response.redirect('http://localhost:1/elsewhere');
    if (this.mode === 'silent') return Promise.withResolvers<Response>().promise;
    if (this.mode === 'huge')
      return this.endless(() => new Uint8Array(1_000_000).fill(1), 'image/jpeg');
    const length = this.mode === 'stream' ? `Content-Length: ${this.photo.byteLength}\r\n` : '';
    const head = encoder.encode(`--frame\r\nContent-Type: image/jpeg\r\n${length}\r\n`);
    const part = Buffer.concat([head, this.photo, encoder.encode('\r\n')]);
    // In pieces, because a picture rarely comes at once.
    let at = 0;
    return this.endless(() => {
      const piece = new Uint8Array(part.subarray(at, at + 700));
      at = at + 700 >= part.length ? 0 : at + 700;
      return piece;
    }, 'multipart/x-mixed-replace; boundary=frame');
  }

  private endless(next: () => Uint8Array, type: string): Response {
    this.watching++;
    const body = new ReadableStream({
      pull: async (controller) => {
        await Bun.sleep(1);
        controller.enqueue(next());
      },
      cancel: () => {
        this.watching--;
      },
    });
    return new Response(body, { headers: { 'Content-Type': type } });
  }
}
