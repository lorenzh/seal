import { MoonrakerPrinter } from '../src/printer/moonraker.ts';

export const API_KEY = 'abc123';
const TIMING = { replyMs: 500, startMs: 300, pollMs: 20 };
/** Bun's own, which has files. */
type Form = Awaited<ReturnType<Request['formData']>>;

/** Stands in for a printer with Klipper. Written after the documentation of Moonraker. */
export class FakeMoonraker {
  readonly uploads = new Map<string, string>();
  /** Everything that would have changed something on a real printer. */
  readonly sent: string[] = [];
  ignores = false;
  state = 'standby';
  file = '';
  works = false;
  klippy = 'ready';
  message = '';
  homed = 'xyz';
  position = [10, 10, 10, 0];
  layers: { current_layer: number | null; total_layer: number | null } = {
    current_layer: null,
    total_layer: null,
  };
  webcams: object[] = [];
  /** How long a command takes to answer. The real one waits for its macro. */
  commandMs = 0;
  refusal = '';

  private readonly http = Bun.serve({ port: 0, fetch: (request) => this.answer(request) });

  get port(): number {
    return this.http.port ?? 0;
  }

  connect(key = API_KEY): MoonrakerPrinter {
    return new MoonrakerPrinter(`localhost:${this.port}`, key, TIMING);
  }

  /** A print of this file runs or waits. */
  show(state: 'printing' | 'paused', file: string): void {
    Object.assign(this, { state, file });
  }

  stop(): void {
    this.http.stop(true);
  }

  private async answer(request: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === '/picture') {
      // The key is not for the camera.
      const strange = request.headers.has('X-Api-Key');
      return new Response(strange ? 'no' : new Uint8Array([0xff, 0xd8, 0xff, 1]));
    }
    if (request.headers.get('X-Api-Key') !== API_KEY) {
      return Response.json({ error: { code: 401, message: 'Unauthorized' } }, { status: 401 });
    }
    const ok = (result: unknown) => Response.json({ result });
    if (pathname === '/server/info') return ok({ klippy_state: this.klippy });
    if (pathname === '/server/webcams/list') return ok({ webcams: this.webcams });
    if (pathname === '/printer/objects/query') return ok({ eventtime: 1, status: this.status() });
    if (pathname === '/server/files/metadata') {
      const content = this.uploads.get(searchParams.get('filename') ?? '');
      if (content === undefined) {
        return Response.json({ error: { message: 'No metadata' } }, { status: 404 });
      }
      return ok({ size: content.length, estimated_time: 1000, layer_count: 50 });
    }
    if (pathname === '/server/files/upload') return this.upload(await request.formData());
    return this.command(pathname, (await request.json()) as Record<string, string>);
  }

  private async upload(form: Form): Promise<Response> {
    const file = form.get('file') as File;
    const content = await file.text();
    if (form.get('checksum') !== new Bun.CryptoHasher('sha256').update(content).digest('hex')) {
      return Response.json({ error: { message: 'Checksum' } }, { status: 422 });
    }
    this.uploads.set(file.name, content);
    // This one is not in a `result`.
    return Response.json({ item: { path: file.name, root: 'gcodes' } }, { status: 201 });
  }

  private async command(path: string, content: Record<string, string>): Promise<Response> {
    const command = path.split('/').at(-1) ?? '';
    this.sent.push(command === 'script' ? (content.script ?? '') : command);
    if (this.refusal) {
      return Response.json({ error: { code: 400, message: this.refusal } }, { status: 400 });
    }
    if (!this.ignores) this.obey(command, content);
    await Bun.sleep(this.commandMs);
    return Response.json({ result: 'ok' });
  }

  private obey(command: string, content: Record<string, string>): void {
    if (command === 'start') this.show('printing', content.filename ?? '');
    if (command === 'pause') this.state = 'paused';
    if (command === 'resume') this.state = 'printing';
    if (command === 'cancel') this.state = 'cancelled';
    if (command === 'script') this.works = true;
  }

  private status(): object {
    return {
      webhooks: { state: this.klippy, state_message: this.message },
      print_stats: {
        ...{ state: this.state, filename: this.file, message: this.message, info: this.layers },
        print_duration: 100,
      },
      virtual_sdcard: { progress: this.state === 'printing' ? 0.25 : 0 },
      idle_timeout: { state: this.works || this.state === 'printing' ? 'Printing' : 'Ready' },
      toolhead: { homed_axes: this.homed, position: this.position },
      extruder: { temperature: 209.8, target: 210 },
      heater_bed: { temperature: 59.9, target: 60 },
    };
  }
}
