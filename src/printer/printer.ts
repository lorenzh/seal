/**
 * What every printer can do, whatever its firmware speaks. A subclass knows the protocol. The rules
 * that keep a print safe are here, so that they are the same for all of them.
 */

export type PrinterStatus = {
  /** Busy means that it does something without printing yet: it heats up to go on, or moves. */
  state: 'idle' | 'printing' | 'finished' | 'failed' | 'stopped' | 'paused' | 'busy' | 'unknown';
  /** Whether a new print can start. It does not know if the bed is empty. */
  ready: boolean;
  camera: boolean;
  /** 0 when there is none, or when the printer has no numbers for its errors. */
  errorCode: number;
  /** What is wrong, for printers that say it in words. */
  problem?: string;
  file: string;
  progressPercent: number;
  /** Both layers are 0 when the printer does not tell them. */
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

/** Where the head may go, from and to, in millimeters. */
export type MoveRange = Record<keyof Position, readonly [number, number]>;

/** Where to move to. The head stays where it is on an axis that is left out. */
export type Place = Partial<Position>;
const AXES = ['x', 'y', 'z'] as const;

export const HEATERS = ['nozzle', 'bed'] as const;
export type Heater = (typeof HEATERS)[number];
/** Degrees for each heater, and 0 turns it off. One that is left out stays as it is. */
export type Heat = Partial<Record<Heater, number>>;

/** Enough for PLA, TPU and PETG. More only with a printer that was tried with it. */
export const HOTTEST: Record<Heater, number> = { nozzle: 260, bed: 100 };
const HEAT_CODES: Record<Heater, string> = { nozzle: 'M104', bed: 'M140' };

export type Identity = { model: string; status: PrinterStatus };

/** Some printers level differently for a smooth plate. */
export type PrintOptions = { texturedPlate: boolean };

/** The printer cannot be reached or did not do what was asked. */
export class PrinterError extends Error {
  override name = 'PrinterError';
}

export const CONTROLS = ['pause', 'resume', 'stop'] as const;
export type Control = (typeof CONTROLS)[number];

type State = PrinterStatus['state'];

/** In which states each command makes sense, and which states show that it worked. */
const COMMANDS: Record<Control, { from: State[]; to: State[] }> = {
  pause: { from: ['printing'], to: ['paused'] },
  // It heats up first, which can take longer than anyone wants to wait here.
  resume: { from: ['paused'], to: ['printing', 'busy'] },
  // Not while it is busy: a KE that gets a stop while it heats up to go on hangs until it is switched
  // off.
  // It stays stopped until someone uses its display, which also makes it idle.
  stop: { from: ['printing', 'paused'], to: ['stopped', 'idle'] },
};

const NEAR_MM = 0.5;

/** How long to wait for an answer and for a state, and how often to look. Tests shorten it. */
export type Timing = { replyMs: number; startMs: number; pollMs: number };
export const TIMING: Timing = { replyMs: 5_000, startMs: 30_000, pollMs: 1_000 };

/** Large files over a weak Wi-Fi connection take minutes. */
export const UPLOAD_MS = 600_000;

/** The command went out. Whether the printer follows it, nobody knows yet. */
export class UnconfirmedError extends PrinterError {}

export abstract class Printer {
  constructor(protected readonly timing: Timing) {}

  /** Only listens. Safe while the printer works. */
  abstract status(): Promise<PrinterStatus>;

  /** What the camera sees now, as JPEG. */
  abstract photo(): Promise<Uint8Array<ArrayBuffer>>;

  /** Makes sure that this is a printer which the subclass can print on, and returns what it is. */
  protected abstract checkModel(): Promise<string>;

  /** Returns once the printer has the whole file. */
  protected abstract upload(gcodeFile: string, name: string): Promise<void>;

  /** Whether a command worked shows in the status. It throws only when the printer refuses it. */
  protected abstract start(name: string, options: PrintOptions): Promise<void>;
  protected abstract send(action: Control): Promise<void>;

  protected async sendGcode(_lines: string[]): Promise<void> {
    throw new PrinterError('Seal cannot move or heat this printer');
  }

  /** Ends connections that stay open between two calls. */
  close(): void {}

  /** What the printer is, and its status. Only listens too. */
  async identify(): Promise<Identity> {
    return { model: await this.checkModel(), status: await this.status() };
  }

  /** Uploads G-code and starts it. Returns once the printer reports that it prints this file. */
  async print(gcodeFile: string, name: string, options: PrintOptions): Promise<void> {
    await this.checkModel();
    await this.upload(gcodeFile, name);

    // The upload took a while, and someone may have used the printer's display.
    const before = await this.status();
    if (!before.ready) {
      throw new PrinterError(`The printer is not ready, it is ${describe(before)}`);
    }

    await this.start(name, options);
    if (await this.reports(({ state, file }) => state === 'printing' && file === name)) return;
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
    const before = await this.status();
    if (before.file !== file) {
      throw new PrinterError('Nothing was sent. The printer has another print by now');
    }
    requireControl(action, before);
    await this.send(action);
    const { to } = COMMANDS[action];
    const done = await this.reports(
      ({ state, ready }) => to.includes(state) && (state !== 'idle' || ready),
    );
    if (done) return;
    throw new UnconfirmedError(
      `The command to ${action} was sent, but the printer does not report it yet. Look at the printer`,
    );
  }

  /**
   * Moves the head to a place, and returns once the printer began. It homes first when it lost its
   * position, which goes down to the middle of the plate. So the plate has to be empty.
   */
  async move(to: Place, range: MoveRange): Promise<void> {
    await this.checkModel();
    const before = await this.status();
    checkMove(to, range, before);
    const height = to.z === undefined ? [] : [`G1 Z${to.z.toFixed(2)} F600`];
    const sideways = (['x', 'y'] as const)
      .filter((axis) => to[axis] !== undefined)
      .map((axis) => `${axis.toUpperCase()}${to[axis]?.toFixed(2)}`);
    const place = sideways.length ? [`G1 ${sideways.join(' ')} F3000`] : [];
    // Up before it goes sideways, and down only after that.
    const goesUp =
      !before.homed || !before.position || (to.z !== undefined && before.position.z < to.z);
    await this.sendGcode([
      ...(before.homed ? [] : ['G28']),
      'G90',
      ...(goesUp ? [...height, ...place] : [...place, ...height]),
    ]);
    const began = await this.reports((now) => {
      const { state, position } = now;
      const problem = problemOf(now);
      if (problem) throw new PrinterError(`The printer reports: ${problem}`);
      if (state === 'busy' || isNear(position, to)) return true;
      return !!position && !!before.position && !isNear(position, before.position);
    });
    if (began) return;
    throw new PrinterError(
      'The command to move was sent, but the printer does not report it yet. Look at the printer',
    );
  }

  /** Refuses what this printer cannot heat now. Turning a heater off is not what it asks about. */
  async requireHeat(heat: Heat): Promise<void> {
    checkHeat(heat);
    requireReady(await this.status());
  }

  /**
   * Sets the temperatures of a printer that does nothing. Returns once the printer reports the targets, and not
   * when it is hot. `own` is what Seal heated. It can turn that off while the printer is busy too.
   */
  async heat(heat: Heat, own: Heat = {}): Promise<void> {
    checkHeat(heat);
    await this.checkModel();
    const before = await this.status();
    const heaters = HEATERS.filter((heater) => heat[heater] !== undefined);
    const onlyOff = heaters.every((heater) => heat[heater] === 0);
    if (!(onlyOff && isBusyWith(own, heaters, before))) requireIdle(before, onlyOff);
    await this.sendGcode(heaters.map((heater) => `${HEAT_CODES[heater]} S${heat[heater]}`));
    const done = await this.reports((now) =>
      heaters.every((heater) => Math.abs(now[heater].target - (heat[heater] ?? 0)) < 1),
    );
    if (done) return;
    throw new PrinterError(
      'The temperature was sent, but the printer does not report it. Look at the printer',
    );
  }

  /** Looks again and again until the status is as expected. False when that takes too long. */
  protected async reports(
    expected: (status: PrinterStatus) => boolean,
    waitMs = this.timing.startMs,
  ): Promise<boolean> {
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline) {
      const now = await this.status().catch(() => undefined);
      if (now && expected(now)) return true;
      await Bun.sleep(this.timing.pollMs);
    }
    return false;
  }
}

/** What is wrong with the printer, in words. */
export function problemOf({ problem, errorCode }: PrinterStatus): string | undefined {
  return problem ?? (errorCode ? `error ${errorCode}` : undefined);
}

/** Refuses what makes no sense in this state. */
export function requireControl(action: Control, { state }: PrinterStatus): void {
  if (COMMANDS[action].from.includes(state)) return;
  throw new PrinterError(`Nothing was sent. The printer is ${state}`);
}

/** Only a printer that does nothing moves, so that the head cannot leave a print or a pause. */
export function requireReady(status: PrinterStatus): void {
  if (status.ready) return;
  throw new PrinterError(`Nothing was sent. The printer is not ready, it is ${describe(status)}`);
}

/** Off is good for a printer with an error too, but not for one that prints or is about to. */
function requireIdle(status: PrinterStatus, onlyOff: boolean): void {
  const works = ['printing', 'paused', 'busy', 'unknown'].includes(status.state);
  if (!onlyOff || works) requireReady(status);
}

/**
 * A print that goes on after a pause is busy too, but with its own temperatures. So only a target that is still
 * the one of Seal can be turned off then. One that is 0 already does no harm.
 */
function isBusyWith(own: Heat, heaters: Heater[], status: PrinterStatus): boolean {
  if (!['busy', 'unknown'].includes(status.state)) return false;
  return heaters.every((heater) => [0, own[heater]].includes(status[heater].target));
}

/** Also keeps anything but whole numbers out of the G-code. */
export function checkHeat(heat: Heat): void {
  const heaters = HEATERS.filter((heater) => heat[heater] !== undefined);
  if (!heaters.length) throw new PrinterError('Pass a temperature for the nozzle, the bed or both');
  for (const heater of heaters) {
    const degrees = heat[heater] ?? Number.NaN;
    if (!Number.isInteger(degrees) || degrees < 0 || degrees > HOTTEST[heater]) {
      throw new PrinterError(
        `The ${heater} takes whole degrees from 0 to ${HOTTEST[heater]} °C, and 0 turns it off`,
      );
    }
  }
}

/** The state, and what is wrong. */
export function describe(status: PrinterStatus): string {
  const problem = problemOf(status);
  return problem ? `${status.state} (${problem})` : status.state;
}

/** Refuses a move that this printer cannot do now. */
export function checkMove(to: Place, range: MoveRange, status: PrinterStatus): void {
  checkPosition(to, range);
  requireReady(status);
  if (to.z !== undefined) return;
  // Sideways at an unknown height, or right above the plate, the nozzle could scratch it.
  const height = status.homed ? status.position?.z : undefined;
  if (height === undefined) {
    throw new PrinterError('The printer does not know how high its nozzle is. Pass z too');
  }
  if (height < range.z[0]) {
    throw new PrinterError(`The nozzle is only ${height} mm above the plate. Pass z too`);
  }
}

/** Also keeps anything but numbers out of the G-code. */
export function checkPosition(position: Place, range: MoveRange): void {
  const given = AXES.filter((axis) => position[axis] !== undefined);
  if (!given.length) throw new PrinterError('Pass x, y or z, or several of them');
  for (const axis of given) {
    const [from, to] = range[axis];
    const place = position[axis] ?? Number.NaN;
    // `!` around, so that it refuses NaN too.
    if (!(place >= from && place <= to)) {
      throw new PrinterError(`${axis.toUpperCase()} has to be between ${from} and ${to} mm`);
    }
  }
}

function isNear(a: Position | undefined, b: Place): boolean {
  return !!a && AXES.every((axis) => Math.abs(a[axis] - (b[axis] ?? a[axis])) < NEAR_MM);
}

/** Cameras answer with an error page too, or with nothing. */
export function requireJpeg(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return bytes;
  throw new PrinterError('The camera did not send a picture');
}

/**
 * Asks a printer over HTTP. The answer can be an error. It follows no redirect, because the request
 * may carry the key of the printer.
 */
export async function ask(
  url: string,
  init: RequestInit = {},
  timeoutMs = TIMING.replyMs,
): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const { pathname, hostname } = new URL(url);
    throw new PrinterError(`The printer did not answer ${pathname}: ${reasonOf(error, hostname)}`);
  }
}

/**
 * Why a connection failed, without the address of the printer. Agents read these errors, and only the
 * owner may see the address. Bun puts it behind a code like `ECONNREFUSED`, also when it had to look up
 * the name first.
 */
export function reasonOf(error: unknown, host: string): string {
  const { message } = error as Error;
  return message
    .replace(/^.*?\b(E[A-Z_]{4,})\b.*$/s, '$1')
    .replaceAll(new RegExp(RegExp.escape(host), 'gi'), 'the printer');
}
