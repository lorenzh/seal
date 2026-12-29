import type { ServerWebSocket } from 'bun';
import { CrealityPrinter } from '../src/printer/creality.ts';
import recorded from './fixtures/printer-status.json';

const GCODE_DIR = '/usr/data/printer_data/gcodes';

/** The firmware takes everything after the headers of the first form field as the file. */
function firstField(form: string): string {
  return form.slice(form.indexOf('\r\n\r\n') + 4, form.lastIndexOf('\r\n--'));
}

/**
 * Stands in for an Ender-3 V3 KE. The status was recorded from a real one while it printed. The
 * upload and file list behave as seen on the real one. The start does too. Pause, resume and stop follow
 * the printer's own web page.
 */
export class FakePrinter {
  readonly commands: Record<string, unknown>[] = [];
  readonly uploads = new Map<string, string>();
  status: Record<string, unknown> = {
    ...recorded,
    ...{ state: 2, deviceState: 0, printProgress: 100, printLeftTime: 0 },
  };
  model = 'F005';
  /** What the camera sends. Without one it does not answer. */
  photo: Uint8Array<ArrayBuffer> | undefined = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  photosTaken = 0;
  /** What goes wrong. */
  fault: 'none' | 'ignores start' | 'ignores control' | 'loses upload' | 'busy after upload' =
    'none';

  private readonly http = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const { pathname, search } = new URL(request.url);
      // The real camera has a port of its own.
      if (search === '?action=snapshot' && this.photo) {
        this.photosTaken++;
        return new Response(this.photo, { headers: { 'Content-Type': 'image/jpeg' } });
      }
      if (pathname === '/info') return Response.json({ mac: '000000000000', model: this.model });
      if (request.method !== 'POST' || !pathname.startsWith('/upload/')) {
        return new Response(null, { status: 404 });
      }
      const name = decodeURIComponent(pathname.slice('/upload/'.length));
      const content = firstField(await request.text());
      if (this.fault !== 'loses upload') this.uploads.set(name, content);
      if (this.fault === 'busy after upload') this.status = { ...recorded };
      return Response.json({ code: 200 });
    },
  });

  private readonly webSocket = Bun.serve({
    port: 0,
    fetch: (request, server) =>
      server.upgrade(request, { data: undefined })
        ? undefined
        : new Response(null, { status: 400 }),
    websocket: {
      open: (socket) => {
        socket.send(JSON.stringify({ ModeCode: 'heart_beat' }));
        // A change can arrive before the full status.
        socket.send(JSON.stringify({ nozzleTemp: '99.000000' }));
        socket.send(JSON.stringify(this.status));
      },
      message: (socket, message) => this.receive(socket, String(message)),
    },
  });

  connect(): CrealityPrinter {
    return new CrealityPrinter(
      'localhost',
      {
        http: this.http.port ?? 0,
        webSocket: this.webSocket.port ?? 0,
        camera: this.http.port ?? 0,
      },
      { replyMs: 500, startMs: 300, pollMs: 20 },
    );
  }

  stop(): void {
    this.http.stop(true);
    this.webSocket.stop(true);
  }

  private receive(socket: ServerWebSocket<undefined>, message: string): void {
    if (message === 'ok') return;
    const command = JSON.parse(message);
    this.commands.push(command);
    if (command.method === 'get' && command.params.reqGcodeFile) {
      const files = [...this.uploads].map(
        ([name, content]) => `${GCODE_DIR}:${name}:${content.length}:0.200000:1795904559:787:;`,
      );
      socket.send(
        JSON.stringify({ retGcodeFileInfo: { totalNum: files.length, fileInfo: files.join('') } }),
      );
    }
    const start = String(command.params.opGcodeFile ?? '');
    if (start.startsWith('printprt:') && this.fault !== 'ignores start') {
      const printFileName = start.slice('printprt:'.length);
      this.status = { ...this.status, state: 1, deviceState: 1, printProgress: 0, printFileName };
      // The firmware drops the connection after it accepted a start.
      socket.close();
    }
    if (command.method !== 'set' || this.fault === 'ignores control') return;
    const { pause, stop } = command.params;
    // The real one takes 0 and 1 here, not true and false.
    if (stop === 1) this.status = { ...this.status, state: 4, deviceState: 0 };
    else if (pause === 1) this.status = { ...this.status, state: 5 };
    else if (pause === 0) this.status = { ...this.status, state: 1 };
  }
}
