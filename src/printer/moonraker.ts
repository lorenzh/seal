import { basename } from 'node:path';
import {
  ask,
  type Control,
  type Position,
  Printer,
  PrinterError,
  type PrinterStatus,
  requireJpeg,
  TIMING,
  UPLOAD_MS,
} from './printer.ts';

/**
 * Printers with Klipper and Moonraker, like a Voron or a rooted Creality.
 * https://moonraker.readthedocs.io describes the requests.
 */

export const MOONRAKER_PORT = 7125;

const STATES: Record<string, PrinterStatus['state']> = {
  standby: 'idle',
  printing: 'printing',
  paused: 'paused',
  complete: 'finished',
  error: 'failed',
  cancelled: 'stopped',
};
const PATHS: Record<Control, string> = {
  pause: '/printer/print/pause',
  resume: '/printer/print/resume',
  stop: '/printer/print/cancel',
};
/** Moonraker answers a command when its macro is done, and homing alone takes a minute. */
const COMMAND_MS = 300_000;
/** The list of cameras rarely changes. */
const CAMERA_MS = 60_000;

type Objects = {
  webhooks?: { state?: string; state_message?: string };
  print_stats?: {
    filename?: string;
    state?: string;
    message?: string;
    print_duration?: number;
    info?: { current_layer?: number | null; total_layer?: number | null };
  };
  virtual_sdcard?: { progress?: number };
  idle_timeout?: { state?: string };
  toolhead?: { homed_axes?: string; position?: number[] };
  extruder?: { temperature?: number; target?: number };
  heater_bed?: { temperature?: number; target?: number };
};
const OBJECTS = [
  ...['webhooks', 'print_stats', 'virtual_sdcard', 'idle_timeout', 'toolhead'],
  ...['extruder', 'heater_bed'],
];
type Metadata = { size?: number; estimated_time?: number; layer_count?: number };
type Webcam = { enabled?: boolean; snapshot_url?: string };

export class MoonrakerPrinter extends Printer {
  private readonly base: string;
  private readonly hostname: string;
  private metadata?: { file: string; is: Promise<Metadata> };
  private camera?: { at: number; url: Promise<string | undefined> };

  constructor(
    host: string,
    private readonly apiKey?: string,
    timing = TIMING,
  ) {
    super(timing);
    const [hostname = '', port = MOONRAKER_PORT] = host.split(':');
    this.hostname = hostname;
    this.base = `http://${hostname}:${port}`;
  }

  async status(): Promise<PrinterStatus> {
    const [{ status }, camera] = await Promise.all([
      this.post<{ status: Objects }>('/printer/objects/query', {
        objects: Object.fromEntries(OBJECTS.map((name) => [name, null])),
      }),
      this.cameraUrl(),
    ]);
    const file = status.print_stats?.filename ?? '';
    return readStatus(status, file ? await this.about(file) : {}, camera !== undefined);
  }

  async photo(): Promise<Uint8Array<ArrayBuffer>> {
    const url = await this.cameraUrl();
    if (!url) throw new PrinterError('Moonraker has no camera with a picture on this printer');
    // Without the key: the camera is another program.
    const response = await ask(url, {}, this.timing.replyMs);
    return requireJpeg(new Uint8Array(await response.arrayBuffer().catch(() => new ArrayBuffer())));
  }

  protected async checkModel(): Promise<string> {
    const info = await this.get<{ klippy_state?: string }>('/server/info');
    if (info?.klippy_state === undefined) {
      throw new PrinterError('This is another device, not a printer with Moonraker');
    }
    return 'a printer with Klipper';
  }

  protected async upload(gcodeFile: string, name: string): Promise<void> {
    const file = Bun.file(gcodeFile);
    const hasher = new Bun.CryptoHasher('sha256');
    for await (const chunk of file.stream()) hasher.update(chunk);
    const form = new FormData();
    form.append('root', 'gcodes');
    form.append('checksum', hasher.digest('hex'));
    form.append('file', file, name);
    await this.request('/server/files/upload', { method: 'POST', body: form }, UPLOAD_MS);

    // Some printers come with an old version that does not know the checksum.
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await Bun.sleep(this.timing.pollMs);
      if ((await this.readMetadata(name)).size === file.size) return;
    }
    throw new PrinterError('The printer does not list the uploaded file. Nothing was started');
  }

  protected start(name: string): Promise<void> {
    return this.begin('/printer/print/start', { filename: name });
  }

  protected send(action: Control): Promise<void> {
    return this.begin(PATHS[action], {});
  }

  protected override sendGcode(lines: string[]): Promise<void> {
    return this.begin('/printer/gcode/script', { script: lines.join('\n') });
  }

  /** Sends a command, and waits only long enough to hear that the printer refuses it. */
  private async begin(path: string, content: object): Promise<void> {
    const answer = this.post(path, content, COMMAND_MS);
    answer.catch(() => undefined);
    await Promise.race([answer, Bun.sleep(this.timing.pollMs)]);
  }

  /** What the slicer wrote into the file that prints. It stays the same while the file prints. */
  private about(file: string): Promise<Metadata> {
    if (this.metadata?.file !== file) this.metadata = { file, is: this.readMetadata(file) };
    return this.metadata.is;
  }

  private async readMetadata(file: string): Promise<Metadata> {
    const path = `/server/files/metadata?filename=${encodeURIComponent(file)}`;
    return (await this.get<Metadata>(path).catch(() => undefined)) ?? {};
  }

  private cameraUrl(): Promise<string | undefined> {
    if (!this.camera || Date.now() - this.camera.at > CAMERA_MS) {
      this.camera = { at: Date.now(), url: this.findCamera() };
    }
    return this.camera.url;
  }

  private async findCamera(): Promise<string | undefined> {
    const found = await this.get<{ webcams?: Webcam[] }>('/server/webcams/list').catch(
      () => undefined,
    );
    for (const { enabled, snapshot_url } of found?.webcams ?? []) {
      if (enabled === false || !snapshot_url) continue;
      // A path belongs to the web page of the printer, not to Moonraker.
      const url = URL.parse(snapshot_url, `http://${this.hostname}/`);
      // Only from the printer itself. Otherwise its settings could make this server read any page.
      if (url?.protocol === 'http:' && url.hostname === this.hostname.toLowerCase())
        return url.href;
    }
    return undefined;
  }

  private get<T>(path: string): Promise<T | undefined> {
    return this.request<T>(path);
  }

  private async post<T>(path: string, content: object, timeoutMs?: number): Promise<T> {
    const init = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(content),
    };
    const result = await this.request<T>(path, init, timeoutMs);
    if (result === undefined) throw new PrinterError(`The printer did not understand ${path}`);
    return result;
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
    timeoutMs = this.timing.replyMs,
  ): Promise<T | undefined> {
    const headers = { ...init.headers, ...(this.apiKey && { 'X-Api-Key': this.apiKey }) };
    const response = await ask(`${this.base}${path}`, { ...init, headers }, timeoutMs);
    const answer = (await response.json().catch(() => undefined)) as
      | { result?: T; error?: { message?: string } }
      | undefined;
    if (response.ok) return answer?.result ?? (answer as T | undefined);
    if (response.status === 401) throw new PrinterError('Moonraker wants another API key');
    const [reason] = (answer?.error?.message ?? `HTTP ${response.status}`).split('\n');
    throw new PrinterError(`The printer answered: ${reason}`);
  }
}

export function readStatus(
  { webhooks, print_stats, virtual_sdcard, idle_timeout, toolhead, ...heaters }: Objects,
  metadata: Metadata,
  camera: boolean,
): PrinterStatus {
  const running = webhooks?.state === undefined || webhooks.state === 'ready';
  const printState = running ? (STATES[print_stats?.state ?? ''] ?? 'unknown') : 'unknown';
  // Klipper calls every command `Printing` here, and has no other sign that the head moves.
  const works = idle_timeout?.state === 'Printing';
  const waits = ['idle', 'finished', 'failed', 'stopped'].includes(printState);
  const problem = running
    ? printState === 'failed'
      ? print_stats?.message
      : undefined
    : webhooks?.state_message;

  const progress = virtual_sdcard?.progress ?? 0;
  const total = print_stats?.info?.total_layer ?? metadata.layer_count ?? 0;
  const layer = print_stats?.info?.current_layer ?? 0;
  const [x, y, z] = toolhead?.position ?? [];
  const position: Position | undefined =
    x !== undefined && y !== undefined && z !== undefined ? { x, y, z } : undefined;
  const heat = ({ temperature = 0, target = 0 } = {}) => ({ temperature, target });
  return {
    state: waits && works ? 'busy' : printState,
    ready: waits && !works,
    camera,
    errorCode: 0,
    ...(problem && { problem: problem.trim().split('\n')[0] }),
    file: basename(print_stats?.filename ?? ''),
    progressPercent: Math.round(progress * 100),
    // The G-code has to tell Klipper the layer. Half an answer would be worse than none.
    ...(print_stats?.info?.current_layer == null
      ? { layer: 0, totalLayers: 0 }
      : { layer, totalLayers: total }),
    secondsLeft: secondsLeft(print_stats?.print_duration ?? 0, progress, metadata.estimated_time),
    nozzle: heat(heaters.extruder),
    bed: heat(heaters.heater_bed),
    ...(position && { position }),
    homed: ['x', 'y', 'z'].every((axis) => toolhead?.homed_axes?.includes(axis)),
  };
}

/** From the slicer's estimate, or without one from how long it took so far. */
function secondsLeft(printed: number, progress: number, estimated?: number): number {
  if (estimated) return Math.max(0, Math.round(estimated * (1 - progress)));
  return progress > 0.01 ? Math.round((printed / progress) * (1 - progress)) : 0;
}
