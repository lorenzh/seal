import { createHash } from 'node:crypto';
import { PrusaLinkPrinter } from '../src/printer/prusalink.ts';

export const PASSWORD = 'secret words';
const REALM = 'Printer API';
const TIMING = { replyMs: 500, startMs: 300, pollMs: 20 };

function md5(text: string): string {
  return createHash('md5').update(text).digest('hex');
}

/** Stands in for a printer with PrusaLink. Written after its description and the source of the firmware. */
export class FakePrusaLink {
  readonly uploads = new Map<string, string>();
  readonly sent: string[] = [];
  readonly requests: Request[] = [];
  ignores = false;
  state = 'IDLE';
  job?: { id: number; file: string };
  nonce = 'first';
  /** The firmware on the printer has no `qop`, the one for the Raspberry Pi can have it. */
  qop = false;
  drive = true;

  private readonly http = Bun.serve({ port: 0, fetch: (request) => this.answer(request) });

  connect(password = PASSWORD): PrusaLinkPrinter {
    return new PrusaLinkPrinter(`localhost:${this.http.port}`, password, TIMING);
  }

  show(state: 'printing' | 'paused', file: string): void {
    this.state = state.toUpperCase();
    this.job = { id: (this.job?.id ?? 40) + 1, file };
  }

  stop(): void {
    this.http.stop(true);
  }

  private async answer(request: Request): Promise<Response> {
    this.requests.push(request.clone());
    const { pathname } = new URL(request.url);
    const body = await request.text();
    if (!this.knows(request, pathname)) {
      const qop = this.qop ? ', qop="auth"' : '';
      return new Response(null, {
        status: 401,
        headers: {
          'WWW-Authenticate': `Digest realm="${REALM}", nonce="${this.nonce}"${qop}, stale="false"`,
        },
      });
    }
    if (pathname === '/api/version') return Response.json({ api: '2.0.0', text: 'PrusaLink' });
    if (pathname === '/api/v1/status') return Response.json(this.status());
    if (pathname === '/api/v1/job') {
      const { job } = this;
      if (!job) return new Response(null, { status: 204 });
      return Response.json({ id: job.id, file: { name: 'SHORT~1.GCO', display_name: job.file } });
    }
    if (pathname === '/api/v1/storage') {
      const usb = { path: '/usb/', type: 'USB', available: this.drive, read_only: false };
      return Response.json({ storage_list: [usb] });
    }
    if (pathname.startsWith('/api/v1/files/usb/')) return this.file(request, pathname, body);
    return this.command(request.method, pathname);
  }

  private file(request: Request, pathname: string, body: string): Response {
    const name = decodeURIComponent(pathname.slice('/api/v1/files/usb/'.length));
    if (request.method === 'PUT') {
      // The firmware refuses a body whose length it does not know.
      if (request.headers.get('Content-Length') !== String(body.length)) {
        return new Response(null, { status: 411 });
      }
      this.uploads.set(name, body);
      if (request.headers.get('Print-After-Upload') === '?1') this.show('printing', name);
      return new Response(null, { status: 201 });
    }
    const content = this.uploads.get(name);
    if (content === undefined) return new Response(null, { status: 404 });
    if (request.method === 'GET') return Response.json({ name, size: content.length });
    this.sent.push('start');
    if (!this.ignores) this.show('printing', name);
    return new Response(null, { status: 204 });
  }

  private command(method: string, pathname: string): Response {
    const [, id, action = 'cancel'] = /^\/api\/v1\/job\/(\d+)(?:\/(\w+))?$/.exec(pathname) ?? [];
    if (Number(id) !== this.job?.id) return new Response(null, { status: 404 });
    if ((action === 'cancel') !== (method === 'DELETE')) return new Response(null, { status: 405 });
    this.sent.push(action);
    if (this.ignores) return new Response(null, { status: 204 });
    if (action === 'pause') this.state = 'PAUSED';
    if (action === 'resume') this.state = 'PRINTING';
    if (action === 'cancel') this.state = 'STOPPED';
    return new Response(null, { status: 204 });
  }

  /** Checks the answer to the challenge like a server does, RFC 2617. */
  private knows(request: Request, pathname: string): boolean {
    const header = request.headers.get('Authorization') ?? '';
    const read = (key: string) => new RegExp(`\\b${key}="?([^",]+)`).exec(header)?.[1] ?? '';
    const user = md5(`maker:${REALM}:${PASSWORD}`);
    const what = md5(`${request.method}:${pathname}`);
    const middle = this.qop ? `${this.nonce}:${read('nc')}:${read('cnonce')}:auth` : this.nonce;
    return header.startsWith('Digest ') && read('response') === md5(`${user}:${middle}:${what}`);
  }

  private status(): object {
    return {
      ...(this.job && { job: { id: this.job.id, progress: 41.6, time_remaining: 600 } }),
      printer: {
        ...{ state: this.state, temp_nozzle: 214.9, target_nozzle: 215 },
        ...{ temp_bed: 60.1, target_bed: 60, axis_z: 1.2 },
      },
    };
  }
}
