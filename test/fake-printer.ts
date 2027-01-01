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
 * upload, file list, start, pause and resume behave as seen on the real one. Stop follows the printer's
 * own web page.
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
  /** How long it heats up before it goes on after a pause, and how long the head moves. */
  busyMs = 0;
  /** How long it still shows the old state after a command to resume. */
  slowMs = 0;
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
    const { pause, stop, gcodeCmd } = command.params;
    if (/^M1[04]/.test(gcodeCmd ?? '')) this.heat(gcodeCmd);
    else if (gcodeCmd) this.move(gcodeCmd);
    // The real one takes 0 and 1 here, not true and false.
    if (stop === 1) this.status = { ...this.status, state: 4, deviceState: 0 };
    else if (pause === 1) this.status = { ...this.status, state: 5 };
    else if (pause === 0) {
      if (this.slowMs) setTimeout(() => this.work({ state: 1 }), this.slowMs);
      else this.work({ state: 1 });
    }
  }

  /** Shows idle with a job for a while, as the real one does while it heats up. */
  private work(then: object): void {
    const done = () => {
      this.status = { ...this.status, ...then };
    };
    if (this.busyMs) {
      this.status = { ...this.status, state: 0, deviceState: 1 };
      setTimeout(done, this.busyMs);
    } else done();
  }

  /** It stays ready while it heats, like the real one. */
  private heat(gcode: string): void {
    const targets = { M104: 'targetNozzleTemp', M140: 'targetBedTemp0' };
    for (const [code, key] of Object.entries(targets)) {
      const degrees = new RegExp(`${code} S(\\d+)`).exec(gcode)?.[1];
      if (degrees) this.status = { ...this.status, [key]: Number(degrees) };
    }
  }

  private move(gcode: string): void {
    const homed = gcode.startsWith('G28') || this.status.autohome === 'X:1 Y:1 Z:1';
    if (!homed) return;
    const before = /X:(\S+) Y:(\S+) Z:(\S+)/.exec(String(this.status.curPosition)) ?? [];
    // An axis that is not named stays where it is.
    const [x, y, z] = ['X', 'Y', 'Z'].map(
      (axis, index) => new RegExp(`${axis}([\\d.]+)`).exec(gcode)?.[1] ?? before[index + 1],
    );
    const { state } = this.status;
    this.work({
      ...{ state, deviceState: 0, autohome: 'X:1 Y:1 Z:1', curPosition: `X:${x} Y:${y} Z:${z}` },
    });
  }
}
