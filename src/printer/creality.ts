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
 * The interface of the Ender-3 V3 KE that its own web page and Creality Print use. It is not
 * documented and has no login. Orca's CrealityPrint.cpp shows the same requests.
 *
 * On the WebSocket, `get` asks and `set` changes something. The printer sends its full status when a
 * client connects, and after that only what changed.
 */

const KE_MODEL = 'F005';
const GCODE_DIR = '/usr/data/printer_data/gcodes';
const STATES = ['idle', 'printing', 'finished', 'failed', 'stopped', 'paused'] as const;

/** A change can arrive before the full status, and a target that is missing would look like a heater that is off. */
const NEEDED = ['state', 'deviceState', 'targetNozzleTemp', 'targetBedTemp0'];

const PARAMS: Record<Control, object> = {
  pause: { pause: 1 },
  resume: { pause: 0 },
  stop: { stop: 1 },
};

export class CrealityPrinter extends Printer {
  constructor(
    private readonly host: string,
    private readonly ports = { http: 80, webSocket: 9999, camera: 8080 },
    timing = TIMING,
  ) {
    super(timing);
  }

  /** Only listens. Safe while the printer works. */
  async status(): Promise<PrinterStatus> {
    return this.converse(undefined, (seen) =>
      NEEDED.every((key) => key in seen) ? readStatus(seen) : undefined,
    );
  }

  /** What the camera sees now, as JPEG. */
  async photo(): Promise<Uint8Array<ArrayBuffer>> {
    const response = await this.request('/?action=snapshot', {}, undefined, this.ports.camera);
    return requireJpeg(new Uint8Array(await response.arrayBuffer().catch(() => new ArrayBuffer())));
  }

  protected start(name: string): Promise<void> {
    return this.command({
      method: 'set',
      params: { opGcodeFile: `printprt:${GCODE_DIR}/${name}` },
    });
  }

  protected send(action: Control): Promise<void> {
    return this.command({ method: 'set', params: PARAMS[action] });
  }

  protected override sendGcode(lines: string[]): Promise<void> {
    // One command, because the firmware stops at the first line that it cannot do.
    return this.command({ method: 'set', params: { gcodeCmd: lines.join('\n') } });
  }

  protected async checkModel(): Promise<string> {
    const response = await this.request('/info');
    // Any device can be at an address that someone typed.
    const info = (await response.json().catch(() => undefined)) as { model?: string } | undefined;
    if (info?.model !== KE_MODEL) {
      const found = info?.model ? `a printer of model ${info.model}` : 'another device';
      throw new PrinterError(`This is ${found}, not an Ender-3 V3 KE`);
    }
    return 'Ender-3 V3 KE';
  }

  protected async upload(gcodeFile: string, name: string): Promise<void> {
    const form = new FormData();
    // Only this field: the firmware writes the headers of a second one into the file.
    form.append('file', Bun.file(gcodeFile), name);
    await this.request(
      `/upload/${encodeURIComponent(name)}`,
      { method: 'POST', body: form },
      UPLOAD_MS,
    );
    await this.checkUpload(name, Bun.file(gcodeFile).size);
  }

  /** The printer may need a moment before it lists a new file. */
  private async checkUpload(name: string, size: number): Promise<void> {
    const entry = `${GCODE_DIR}:${name}:${size}:`;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await Bun.sleep(this.timing.pollMs);
      const files = await this.converse({ method: 'get', params: { reqGcodeFile: 1 } }, (seen) => {
        const list = seen.retGcodeFileInfo as { fileInfo?: string } | undefined;
        return list ? (list.fileInfo ?? '') : undefined;
      });
      if (files.split(';').some((file) => file.trim().startsWith(entry))) return;
    }
    throw new PrinterError('The printer does not list the uploaded file. Nothing was started');
  }

  private async request(
    path: string,
    init: RequestInit = {},
    timeoutMs = this.timing.replyMs,
    port = this.ports.http,
  ) {
    const response = await ask(`http://${this.host}:${port}${path}`, init, timeoutMs);
    if (response.ok) return response;
    throw new PrinterError(`The printer did not answer ${path}: HTTP ${response.status}`);
  }

  /** Sends one command. The printer does not acknowledge it, and may close the connection. */
  private async command(command: object): Promise<void> {
    const sentAt = Date.now();
    await this.converse(command, () =>
      Date.now() - sentAt > this.timing.pollMs ? true : undefined,
    )
      // Whether it worked shows in the status, not here.
      .catch(() => undefined);
  }

  /** Connects, sends a command if there is one, and reads until `pick` finds what it needs. */
  private converse<T>(
    command: object | undefined,
    pick: (seen: Record<string, unknown>) => T | undefined,
  ): Promise<T> {
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    const socket = new WebSocket(`ws://${this.host}:${this.ports.webSocket}/`);
    const seen: Record<string, unknown> = {};
    const fail = (reason: string) => reject(new PrinterError(`The printer ${reason}`));
    const timer = setTimeout(() => fail('did not answer in time'), this.timing.replyMs);

    socket.onopen = () => {
      if (command) socket.send(JSON.stringify(command));
    };
    socket.onerror = () => fail('cannot be reached');
    socket.onclose = () => fail('closed the connection');
    socket.onmessage = ({ data }) => {
      const text = String(data);
      // The firmware drops clients that do not acknowledge its heartbeat.
      if (text.includes('heart_beat')) return socket.send('ok');
      try {
        Object.assign(seen, JSON.parse(text));
      } catch {
        return;
      }
      const picked = pick(seen);
      if (picked !== undefined) resolve(picked);
    };
    return promise.finally(() => {
      clearTimeout(timer);
      socket.close();
    });
  }
}

/** Reads values like `X:158.86 Y:18.21 Z:6.87`. */
function readAxes(text: unknown): Position | undefined {
  const found = /^X:(-?[\d.]+) Y:(-?[\d.]+) Z:(-?[\d.]+)$/.exec(String(text ?? '').trim());
  return found ? { x: Number(found[1]), y: Number(found[2]), z: Number(found[3]) } : undefined;
}

/**
 * How much of the print time is over. `printProgress` does not follow the time: it stayed at 84 while the
 * last layer printed for minutes, and then went to 100. Before the first layer it is all there is.
 */
function readProgress(
  state: PrinterStatus['state'],
  layers: { done: number; total: number },
  { printed, left }: { printed: number; left: number },
  reported: number,
): number {
  if (!['printing', 'paused', 'busy'].includes(state) || layers.done === 0) return reported;
  // Only a finished print is at 100.
  if (left > 0 && printed > 0) return Math.min(99, Math.round((100 * printed) / (printed + left)));
  return left === 0 && layers.done === layers.total ? 99 : reported;
}

/** Temperatures and some other numbers arrive as strings. */
export function readStatus(raw: Record<string, unknown>): PrinterStatus {
  const number = (key: string) => Number(raw[key] ?? 0) || 0;
  const known = STATES[Number(raw.state)] ?? 'unknown';
  const state = known === 'idle' && number('deviceState') > 0 ? 'busy' : known;
  const position = readAxes(raw.curPosition);
  const homed = readAxes(raw.autohome);
  const layers = { done: number('layer'), total: number('TotalLayer') };
  const times = { printed: number('printJobTime'), left: number('printLeftTime') };
  const errorCode = Number((raw.err as { errcode?: number } | undefined)?.errcode ?? 0);
  return {
    state,
    // `deviceState` stays above 0 while a job runs or the printer moves. `repoPlrStatus` asks whether to
    // go on after a power cut.
    ready:
      ['idle', 'finished', 'failed', 'stopped'].includes(state) &&
      raw.deviceState === 0 &&
      errorCode === 0 &&
      number('repoPlrStatus') === 0,
    camera: raw.video === 1,
    errorCode,
    file: basename(String(raw.printFileName ?? '')),
    progressPercent: readProgress(state, layers, times, number('printProgress')),
    layer: layers.done,
    totalLayers: layers.total,
    secondsLeft: times.left,
    nozzle: { temperature: number('nozzleTemp'), target: number('targetNozzleTemp') },
    bed: { temperature: number('bedTemp0'), target: number('targetBedTemp0') },
    ...(position && { position }),
    homed: homed?.x === 1 && homed.y === 1 && homed.z === 1,
  };
}
