import { asc, eq } from 'drizzle-orm';
import type { Db } from '../db/database.ts';
import { printers } from '../db/schema.ts';
import type { Plate } from '../orca/plates.ts';
import {
  type Control,
  type Position,
  type Printer,
  PrinterError,
  type PrinterStatus,
} from '../printer/creality.ts';
import { requireOwner } from './actor.ts';
import type { Audit } from './audit.ts';
import type { Profiles } from './profiles.ts';
import { RequestError } from './request-error.ts';

export type PrinterConfig = Omit<typeof printers.$inferSelect, 'position'>;

export type PrinterOverview = Omit<PrinterConfig, 'host'> &
  ({ online: true; status: PrinterStatus } | { online: false; problem: string });

/** How long a status stays good enough to show. Every reading opens a connection to the printer. */
const STATUS_MS = 5_000;

/** Everyone who watches gets the same picture, so that more viewers are no more work for the printer. */
const PHOTO_MS = 150;

const DONE = {
  pause: 'print-paused',
  resume: 'print-resumed',
  stop: 'print-stopped',
} as const;

type Photo = { photo: Promise<Uint8Array<ArrayBuffer>>; doneAt: number };

type Reading = { at: number; shown: Promise<PrinterStatus>; failed: boolean };

/** The printers at home. Only the owner adds them and sees or changes their address. */
export class Printers {
  private readonly readings = new Map<string, Reading>();
  private readonly photos = new Map<string, Photo>();

  /** The owner changes a print, so its new state is no news. Called before and after. */
  onControl: (printer: string, action: Control, file: string) => void = () => {};

  constructor(
    private readonly db: Db,
    private readonly profiles: Pick<Profiles, 'systemProfile'>,
    private readonly open: (host: string) => Printer,
    private readonly audit: Audit,
  ) {}

  hasAny(): boolean {
    return this.configs().length > 0;
  }

  async list(): Promise<PrinterOverview[]> {
    return Promise.all(
      this.configs().map(async ({ host, ...config }) => {
        try {
          return { ...config, online: true as const, status: await this.recentStatus(host) };
        } catch (error) {
          if (!(error instanceof PrinterError)) throw error;
          return { ...config, online: false as const, problem: error.message };
        }
      }),
    );
  }

  /**
   * Only to show. A print checks the printer itself. A printer that is off takes seconds to fail, so
   * its last answer stays until the next one is there. Otherwise all printers would wait for it.
   */
  private recentStatus(host: string): Promise<PrinterStatus> {
    const last = this.readings.get(host);
    if (last && Date.now() - last.at < STATUS_MS) return last.shown;
    const status = this.open(host).status();
    const reading: Reading = {
      ...{ at: Date.now(), shown: last?.failed ? last.shown : status, failed: !!last?.failed },
    };
    const settle = (failed: boolean) => Object.assign(reading, { shown: status, failed });
    status.then(
      () => settle(false),
      () => settle(true),
    );
    this.readings.set(host, reading);
    return reading.shown;
  }

  /** What the camera of a printer sees now, as JPEG. */
  async photo(name: string): Promise<Uint8Array<ArrayBuffer>> {
    const { host, connection } = await this.get(name);
    const last = this.photos.get(host);
    if (last && Date.now() - last.doneAt < PHOTO_MS) return last.photo;
    // Until it is there, `doneAt` lies in the future and everyone waits for the same one.
    const taken: Photo = { photo: connection.photo(), doneAt: Infinity };
    this.photos.set(host, taken);
    const done = () => {
      taken.doneAt = Date.now();
    };
    taken.photo.then(done, done);
    return taken.photo;
  }

  /**
   * Pauses, resumes or stops a print. `file` is what the owner saw printing, and `askedBy` the agent
   * that wanted it.
   */
  async control(name: string, action: Control, file: string, askedBy?: string): Promise<void> {
    requireOwner();
    const { host, connection } = await this.get(name);
    this.onControl(name, action, file);
    try {
      await connection.control(action, file);
    } finally {
      // The next look has to show what happened.
      this.readings.delete(host);
    }
    // Once more, because a look at the printer in the meantime still saw the old state.
    this.onControl(name, action, file);
    this.audit.add(DONE[action], `${fileTitle(file)} on ${name}${by(askedBy)}`);
  }

  /** Moves the head of a printer that does nothing else. Homes it first when it has to. */
  async move(name: string, to: Position, askedBy?: string): Promise<void> {
    requireOwner();
    const { host, connection } = await this.get(name);
    try {
      await connection.move(to);
    } finally {
      this.readings.delete(host);
    }
    this.audit.add('head-moved', `${name} to X ${to.x}, Y ${to.y}, Z ${to.z}${by(askedBy)}`);
  }

  async get(name: string): Promise<PrinterConfig & { connection: Printer }> {
    const config = this.find(name);
    return { ...config, connection: this.open(config.host) };
  }

  /** With the address, for the owner to edit. */
  config(name: string): PrinterConfig {
    requireOwner();
    return this.find(name);
  }

  /** Looks whether a printer that works with slicer answers at this address. It changes nothing there. */
  test(host: string): Promise<PrinterStatus> {
    requireOwner();
    checkHost(host);
    return this.open(host).identify();
  }

  async add(printer: PrinterConfig): Promise<PrinterConfig> {
    requireOwner();
    await this.profiles.systemProfile('machine', printer.profile);
    this.checkFree(printer);
    this.db.insert(printers).values(printer).run();
    this.audit.add('printer-added', printer.name);
    return printer;
  }

  /** Changes the given details. Agents may only record that another build plate is on the printer. */
  async change(name: string, { plate, ...details }: Partial<PrinterConfig>): Promise<void> {
    const onlyPlate = Object.keys(details).length === 0;
    if (!onlyPlate) requireOwner();
    if (details.profile) await this.profiles.systemProfile('machine', details.profile);
    const before = this.find(name);
    const after = { ...before, ...details, ...(plate && { plate }) };
    this.checkFree(after, before);
    this.db.update(printers).set(after).where(eq(printers.name, name)).run();
    if (plate && plate !== before.plate) this.audit.add('plate-changed', `${after.name}: ${plate}`);
    if (!onlyPlate) {
      const renamed = after.name === name ? '' : `, before ${name}`;
      this.audit.add('printer-changed', `${after.name}${renamed}`);
    }
  }

  /** Forgets a printer. A print that runs on it goes on. */
  remove(name: string): void {
    requireOwner();
    this.find(name);
    this.db.delete(printers).where(eq(printers.name, name)).run();
    this.audit.add('printer-removed', name);
  }

  /** The name of a printer that a machine profile describes. */
  withProfile(profile: string): string | undefined {
    return this.configs().find((printer) => printer.profile === profile)?.name;
  }

  /** The plate on the printer with this machine profile, if all such printers have the same one. */
  async plateFor(profile: string): Promise<Plate | undefined> {
    const plates = new Set(
      this.configs()
        .filter((p) => p.profile === profile)
        .map((p) => p.plate),
    );
    return plates.size === 1 ? [...plates][0] : undefined;
  }

  /** Two entries for one printer look like two printers, and a print to either of them starts it. */
  private checkFree({ name, host }: PrinterConfig, before?: PrinterConfig): void {
    checkHost(host);
    const others = this.configs().filter((printer) => printer.name !== before?.name);
    if (others.some((printer) => printer.name === name)) {
      throw new RequestError(`There is a printer "${name}" already`);
    }
    const same = others.find((printer) => printer.host.toLowerCase() === host.toLowerCase());
    if (same && host !== before?.host) {
      throw new RequestError(`"${same.name}" has this address already`);
    }
  }

  private find(name: string): PrinterConfig {
    const config = this.configs().find((printer) => printer.name === name);
    if (!config) throw new RequestError(`There is no printer "${name}"`);
    return config;
  }

  private configs(): PrinterConfig[] {
    const rows = this.db.select().from(printers).orderBy(asc(printers.position)).all();
    return rows.map(({ position: _, ...printer }) => printer);
  }
}

/** The name of the model in a file name that `Prints` made. Other files keep theirs. */
export function fileTitle(file: string): string {
  return file.replace(/\.gcode$/i, '').replace(/-[0-9a-f]{8}$/, '');
}

function by(agent?: string): string {
  return agent ? `, asked by ${agent}` : '';
}

function checkHost(host: string): void {
  if (!/^[\w.-]+$/.test(host)) {
    throw new RequestError('Give only the address of the printer, like 192.0.2.20');
  }
}
