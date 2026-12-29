import { ElegooPrinter } from '../src/printer/elegoo.ts';

const BOARD = '0a1b2c3d';
const TIMING = { replyMs: 500, startMs: 300, pollMs: 20 };
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 0xff, 0xd9];

type Command = { Cmd: number; Data: Record<string, unknown>; RequestID: string };
/** Bun's own, which has files. */
type Form = Awaited<ReturnType<Request['formData']>>;

/** Stands in for a Centauri Carbon. Written after the notes of OpenCentauri and Orca's own code. */
export class FakeElegoo {
  readonly uploads = new Map<string, string>();
  readonly sent: string[] = [];
  readonly started: Record<string, unknown>[] = [];
  ignores = false;
  name = 'Centauri Carbon';
  machine = [0];
  print = { Status: 0, Filename: '' };
  /** What the printer answers to a command. 0 is yes. */
  ack = 0;
  /** Breaks the file on its way. */
  loses = false;
  private parts = Buffer.alloc(0);

  private readonly http = Bun.serve({
    port: 0,
    fetch: async (request) => {
      if (new URL(request.url).pathname === '/video') return this.video();
      return this.upload(await request.formData());
    },
  });

  private readonly webSocket = Bun.serve({
    port: 0,
    fetch: (request, server) =>
      server.upgrade(request, { data: undefined })
        ? undefined
        : new Response(null, { status: 400 }),
    websocket: {
      message: (socket, message) => {
        for (const answer of this.receive(JSON.parse(String(message)).Data)) {
          socket.send(JSON.stringify(answer));
        }
      },
    },
  });

  connect(): ElegooPrinter {
    const http = this.http.port ?? 0;
    const ports = { http, webSocket: this.webSocket.port ?? 0, camera: http };
    return new ElegooPrinter('localhost', ports, TIMING);
  }

  show(state: 'printing' | 'paused', file: string): void {
    this.machine = [1];
    this.print = { Status: state === 'printing' ? 13 : 6, Filename: file };
  }

  stop(): void {
    this.http.stop(true);
    this.webSocket.stop(true);
  }

  private async upload(form: Form): Promise<Response> {
    const file = form.get('File') as File;
    if (Number(form.get('Offset')) === 0) this.parts = Buffer.alloc(0);
    if (Number(form.get('Offset')) !== this.parts.length) return Response.json({ code: '111111' });
    this.parts = Buffer.concat([this.parts, await file.bytes()]);
    if (this.parts.length < Number(form.get('TotalSize'))) return Response.json({ code: '000000' });
    const sum = new Bun.CryptoHasher('md5').update(this.parts).digest('hex');
    if (this.loses || form.get('S-File-MD5') !== sum) return Response.json({ code: '222222' });
    this.uploads.set(file.name, this.parts.toString());
    return Response.json({ code: '000000', data: {}, success: true });
  }

  /** The real one never ends. */
  private video(): Response {
    const head = Buffer.from('--frame\r\nContent-Type: image/jpeg\r\n\r\n');
    const stream = new ReadableStream({
      start: (controller) => {
        controller.enqueue(Buffer.concat([head, Buffer.from(JPEG.slice(0, 5))]));
        controller.enqueue(Buffer.from([...JPEG.slice(5), 13, 10]));
      },
    });
    return new Response(stream, {
      headers: { 'Content-Type': 'multipart/x-mixed-replace; boundary=frame' },
    });
  }

  private receive({ Cmd, Data, RequestID }: Command): object[] {
    const answer = (content: object) => ({
      Data: { Cmd, RequestID, MainboardID: BOARD, Data: content },
      Topic: `sdcp/response/${BOARD}`,
    });
    if (Cmd === 0) return [answer({ Ack: 0 }), { Status: this.status(), Topic: 'sdcp/status' }];
    if (Cmd === 1) {
      const about = { MachineName: this.name, MainboardID: BOARD, CameraStatus: 1 };
      return [answer({ Ack: 0 }), { Attributes: about, Topic: 'sdcp/attributes' }];
    }
    if (Cmd !== 386) this.obey(Cmd, Data);
    // The answer to someone else must not count.
    const other = { Data: { Cmd, RequestID: 'other', Data: { Ack: 1 - this.ack } } };
    return [other, answer({ Ack: this.ack })];
  }

  private obey(command: number, data: Record<string, unknown>): void {
    const names: Record<number, string> = {
      128: 'start',
      129: 'pause',
      130: 'stop',
      131: 'resume',
    };
    this.sent.push(names[command] ?? String(command));
    if (command === 128) this.started.push(data);
    if (this.ignores || this.ack) return;
    if (command === 128) this.show('printing', String(data.Filename));
    if (command === 129) this.print.Status = 6;
    if (command === 131) this.print.Status = 13;
    if (command === 130) {
      this.print.Status = 8;
      this.machine = [0];
    }
  }

  private status(): object {
    return {
      ...{ CurrentStatus: this.machine, TempOfNozzle: 219.6, TempTargetNozzle: 220 },
      ...{ TempOfHotbed: 60, TempTargetHotbed: 60, CurrenCoord: '10.00,20.50,3.20' },
      PrintInfo: {
        ...{ CurrentLayer: 12, TotalLayer: 48, CurrentTicks: 300, TotalTicks: 1200 },
        ...{ Progress: 25, ErrorNumber: 0, ...this.print },
      },
    };
  }
}
