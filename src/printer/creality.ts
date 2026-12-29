import { basename } from 'node:path';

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

export type PrinterStatus = {
  /** Busy means that it does something without printing yet: it heats up to go on, or moves. */
  state: (typeof STATES)[number] | 'busy' | 'unknown';
  /** Whether a new print can start. It does not know if the bed is empty. */
  ready: boolean;
  camera: boolean;
  errorCode: number;
  file: string;
  progressPercent: number;
  layer: number;
  totalLayers: number;
  secondsLeft: number;
  nozzle: { temperature: number; target: number };
  bed: { temperature: number; target: number };
  /** Where the nozzle is, in millimeters. Only right when the printer is homed. */
  position?: Position;
  homed: boolean;
};

export type Position = { x: number; y: number; z: number };

/** The space of the KE. The lowest height keeps the nozzle away from the plate and its clips. */
export const MOVE_RANGE = { x: [0, 220], y: [0, 220], z: [5, 240] } as const;
const NEAR_MM = 0.5;

/** The printer cannot be reached or did not do what was asked. */
export class PrinterError extends Error {
  override name = 'PrinterError';
}

export type Printer = Pick<
  CrealityPrinter,
  'status' | 'identify' | 'photo' | 'print' | 'control' | 'move'
>;

export const CONTROLS = ['pause', 'resume', 'stop'] as const;
export type Control = (typeof CONTROLS)[number];

type State = PrinterStatus['state'];
/** What each command sends, in which states it makes sense, and which states show that it worked. */
const COMMANDS: Record<Control, { params: object; from: State[]; to: State[] }> = {
  pause: { params: { pause: 1 }, from: ['printing'], to: ['paused'] },
  // It heats up first, which can take longer than anyone wants to wait here.
  resume: { params: { pause: 0 }, from: ['paused'], to: ['printing', 'busy'] },
  // Not while it is busy: a KE that gets a stop while it heats up to go on hangs until it is switched
  // off.
  // It stays stopped until someone uses its display, which also makes it idle.
  stop: { params: { stop: 1 }, from: ['printing', 'paused'], to: ['stopped', 'idle'] },
};

type Timing = { replyMs: number; startMs: number; pollMs: number };

export class CrealityPrinter {
  constructor(
    private readonly host: string,
    private readonly ports = { http: 80, webSocket: 9999, camera: 8080 },
    private readonly timing: Timing = { replyMs: 5_000, startMs: 30_000, pollMs: 1_000 },
  ) {}

  /** Only listens. Safe while the printer works. */
  async status(): Promise<PrinterStatus> {
    return this.converse(undefined, (seen) =>
      'state' in seen && 'deviceState' in seen ? readStatus(seen) : undefined,
    );
  }

  /** The status of a printer that is known to be one this class can print on. Only listens too. */
  async identify(): Promise<PrinterStatus> {
    await this.checkModel();
    return this.status();
  }

  /** What the camera sees now, as JPEG. */
  async photo(): Promise<Uint8Array<ArrayBuffer>> {
    const response = await this.request('/?action=snapshot', {}, undefined, this.ports.camera);
    const photo = new Uint8Array(await response.arrayBuffer().catch(() => new ArrayBuffer()));
    if (photo[0] !== 0xff || photo[1] !== 0xd8) {
      throw new PrinterError('The camera did not send a picture');
    }
    return photo;
  }

  /** Uploads G-code and starts it. Returns once the printer reports that it prints this file. */
  async print(gcodeFile: string, name: string): Promise<void> {
    await this.checkModel();
    await this.upload(gcodeFile, name);
    await this.checkUpload(name, Bun.file(gcodeFile).size);

    // The upload took a while, and someone may have used the printer's display.
    const before = await this.status();
    if (!before.ready) throw new PrinterError(`The printer is not ready, it is ${before.state}`);

    const path = `${GCODE_DIR}/${name}`;
    await this.send({ method: 'set', params: { opGcodeFile: `printprt:${path}` } });
    const deadline = Date.now() + this.timing.startMs;
    while (Date.now() < deadline) {
      const now = await this.status().catch(() => undefined);
      if (now?.state === 'printing' && now.file === name) return;
      await Bun.sleep(this.timing.pollMs);
    }
    throw new PrinterError(
      'The start was sent, but the printer does not report the print. Look at the printer before you try again',
    );
  }

  /**
   * Pauses, resumes or stops the print of this file. Returns once the printer reports it. Refuses when
   * something else prints by now, so that nobody stops a print they did not mean.
   */
  async control(action: Control, file: string): Promise<void> {
    await this.checkModel();
    const { params, to } = COMMANDS[action];
    const before = await this.status();
    if (before.file !== file) {
      throw new PrinterError('Nothing was sent. The printer has another print by now');
    }
    requireControl(action, before);
    await this.send({ method: 'set', params });
    const deadline = Date.now() + this.timing.startMs;
    while (Date.now() < deadline) {
      const now = await this.status().catch(() => undefined);
      if (now && to.includes(now.state) && (now.state !== 'idle' || now.ready)) return;
      await Bun.sleep(this.timing.pollMs);
    }
    throw new PrinterError(
      `The command to ${action} was sent, but the printer does not report it yet. Look at the printer`,
    );
  }

  /**
   * Moves the head to a place, and returns once the printer began. It homes first when it lost its
   * position, which goes down to the middle of the plate. So the plate has to be empty.
   */
  async move(to: Position): Promise<void> {
    checkPosition(to);
    await this.checkModel();
    const before = await this.status();
    requireReady(before);
    const height = `G1 Z${to.z.toFixed(2)} F600`;
    const place = `G1 X${to.x.toFixed(2)} Y${to.y.toFixed(2)} F3000`;
    // Up before it goes sideways, and down only after that.
    const goesUp = !before.homed || !before.position || before.position.z < to.z;
    const lines = [
      ...(before.homed ? [] : ['G28']),
      'G90',
      ...(goesUp ? [height, place] : [place, height]),
    ];
    // One command, because the firmware stops at the first line that it cannot do.
    await this.send({ method: 'set', params: { gcodeCmd: lines.join('\n') } });
    const deadline = Date.now() + this.timing.startMs;
    while (Date.now() < deadline) {
      const now = await this.status().catch(() => undefined);
      if (now?.errorCode) throw new PrinterError(`The printer reports error ${now.errorCode}`);
      if (now && (now.state === 'busy' || isNear(now.position, to))) return;
      if (now?.position && before.position && !isNear(now.position, before.position)) return;
      await Bun.sleep(this.timing.pollMs);
    }
    throw new PrinterError(
      'The command to move was sent, but the printer does not report it yet. Look at the printer',
    );
  }

  private async checkModel(): Promise<void> {
    const response = await this.request('/info');
    // Any device can be at an address that someone typed.
    const info = (await response.json().catch(() => undefined)) as { model?: string } | undefined;
    if (info?.model !== KE_MODEL) {
      const found = info?.model ? `a printer of model ${info.model}` : 'another device';
      throw new PrinterError(`This is ${found}, not an Ender-3 V3 KE`);
    }
  }

  private async upload(gcodeFile: string, name: string): Promise<void> {
    const form = new FormData();
    // Only this field: the firmware writes the headers of a second one into the file.
    form.append('file', Bun.file(gcodeFile), name);
    // Large files over a weak Wi-Fi connection take minutes.
    await this.request(
      `/upload/${encodeURIComponent(name)}`,
      { method: 'POST', body: form },
      600_000,
    );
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
    try {
      const response = await fetch(`http://${this.host}:${port}${path}`, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.ok) return response;
      throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      throw new PrinterError(`The printer did not answer ${path}: ${(error as Error).message}`);
    }
  }

  /** Sends one command. The printer does not acknowledge it, and may close the connection. */
  private async send(command: object): Promise<void> {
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

/** Refuses what makes no sense in this state. */
export function requireControl(action: Control, { state }: PrinterStatus): void {
  if (COMMANDS[action].from.includes(state)) return;
  throw new PrinterError(`Nothing was sent. The printer is ${state}`);
}

/** Only a printer that does nothing moves, so that the head cannot leave a print or a pause. */
export function requireReady({ ready, state, errorCode }: PrinterStatus): void {
  if (ready) return;
  const error = errorCode ? ` with error ${errorCode}` : '';
  throw new PrinterError(`Nothing was sent. The printer is not ready, it is ${state}${error}`);
}

/** Also keeps anything but numbers out of the G-code. */
export function checkPosition(position: Position): void {
  for (const axis of ['x', 'y', 'z'] as const) {
    const [from, to] = MOVE_RANGE[axis];
    // `!` around, so that it refuses NaN too.
    if (!(position[axis] >= from && position[axis] <= to)) {
      throw new PrinterError(`${axis.toUpperCase()} has to be between ${from} and ${to} mm`);
    }
  }
}

function isNear(a: Position | undefined, b: Position): boolean {
  return !!a && (['x', 'y', 'z'] as const).every((axis) => Math.abs(a[axis] - b[axis]) < NEAR_MM);
}

/** Reads values like `X:158.86 Y:18.21 Z:6.87`. */
function readAxes(text: unknown): Position | undefined {
  const found = /^X:(-?[\d.]+) Y:(-?[\d.]+) Z:(-?[\d.]+)$/.exec(String(text ?? '').trim());
  return found ? { x: Number(found[1]), y: Number(found[2]), z: Number(found[3]) } : undefined;
}

/** Temperatures and some other numbers arrive as strings. */
export function readStatus(raw: Record<string, unknown>): PrinterStatus {
  const number = (key: string) => Number(raw[key] ?? 0) || 0;
  const known = STATES[Number(raw.state)] ?? 'unknown';
  const state = known === 'idle' && number('deviceState') > 0 ? 'busy' : known;
  const position = readAxes(raw.curPosition);
  const homed = readAxes(raw.autohome);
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
    progressPercent: number('printProgress'),
    layer: number('layer'),
    totalLayers: number('TotalLayer'),
    secondsLeft: number('printLeftTime'),
    nozzle: { temperature: number('nozzleTemp'), target: number('targetNozzleTemp') },
    bed: { temperature: number('bedTemp0'), target: number('targetBedTemp0') },
    ...(position && { position }),
    homed: homed?.x === 1 && homed.y === 1 && homed.z === 1,
  };
}
