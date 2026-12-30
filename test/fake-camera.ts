import { encode } from 'jpeg-js';

const encoder = new TextEncoder();

/** A picture of one shade of gray. */
export function grayPhoto(gray: number, width = 640, height = 480): Uint8Array<ArrayBuffer> {
  return new Uint8Array(
    encode({ data: Buffer.alloc(width * height * 4, gray), width, height }, 90).data,
  );
}

type Color = [red: number, green: number, blue: number];

/** A drawn printer in a room, to work on the web interface. `shift` moves the plate, for another angle. */
export function scenePhoto(shift = 0, width = 1280, height = 720): Uint8Array<ArrayBuffer> {
  const inside = (x: number, y: number, [left, top, right, bottom]: number[]) =>
    x >= (left ?? 0) && x < (right ?? 0) && y >= (top ?? 0) && y < (bottom ?? 0);
  const colorAt = (x: number, y: number): Color => {
    // The part, the nozzle, the beam of the printer and the plate, then the room.
    const at = x - shift;
    if (inside(at, y, [0.42, 0.56, 0.6, 0.72])) return [232, 112, 95];
    if (inside(at, y, [0.47, 0.36, 0.55, 0.53])) return [70, 74, 82];
    if (inside(at, y, [0.5, 0.53, 0.52, 0.56])) return [196, 160, 84];
    if (inside(x, y, [0, 0.38, 1, 0.43])) return [48, 52, 60];
    const edge = 0.24 - (y - 0.62) * 0.35;
    if (y > 0.62 && y < 0.92 && at > edge && at < 1 - edge) return [62, 66, 72];
    if (y > 0.62) return [120, 104, 88];
    if (inside(x, y, [0.08, 0.05, 0.3, 0.3])) return [196, 220, 234];
    if (inside(x, y, [0.7, 0.1, 0.92, 0.34])) return [146, 102, 70];
    return [206, 196, 180];
  };
  const data = Buffer.alloc(width * height * 4, 255);
  for (let i = 0; i < width * height; i++) {
    data.set(colorAt((i % width) / width, Math.floor(i / width) / height), i * 4);
  }
  return new Uint8Array(encode({ data, width, height }, 90).data);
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
