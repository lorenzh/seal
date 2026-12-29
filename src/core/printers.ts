import { asc, eq } from 'drizzle-orm';
import type { Db } from '../db/database.ts';
import { printers } from '../db/schema.ts';
import type { Plate } from '../orca/plates.ts';
import { BAMBU_VENDOR, type BuildSpace } from '../orca/system-profiles.ts';
import {
  type Access,
  CONNECTION_INFO,
  CONNECTIONS,
  type Connection,
  type ConnectionInfo,
} from '../printer/connections.ts';
import {
  type Control,
  type Identity,
  type MoveRange,
  type Position,
  type Printer,
  PrinterError,
  type PrinterStatus,
} from '../printer/printer.ts';
import { requireOwner } from './actor.ts';
import type { Audit } from './audit.ts';
import type { Profiles } from './profiles.ts';
import { RequestError } from './request-error.ts';

type Stored = Omit<typeof printers.$inferSelect, 'position'>;

/** What the owner sees. Not the secret, only whether there is one. */
export type PrinterConfig = Omit<Stored, 'secret'> & { hasSecret: boolean };

/** Without a connection it is a Creality, which was the only one at first. */
export type NewPrinter = {
  name: string;
  host: string;
  profile: string;
  plate: Plate;
  connection?: Connection;
  /** An empty text removes it. */
  secret?: string;
  serial?: string;
};

export type PrinterOverview = {
  name: string;
  connection: Connection;
  profile: string;
  plate: Plate;
  /** Where it can print. */
  space?: BuildSpace;
  /** Where its head can go. Missing when slicer cannot move it. */
  moveRange?: MoveRange;
} & ({ online: true; status: PrinterStatus } | { online: false; problem: string });

/** How long a status stays good enough to show. Every reading can open a connection to the printer. */
const STATUS_MS = 5_000;

/** Everyone who watches gets the same picture, so that more viewers are no more work for the printer. */
const PHOTO_MS = 150;

/** Keeps the nozzle away from the plate and its clips, and from the top. */
const MARGIN_MM = 5;

const DONE = {
  pause: 'print-paused',
  resume: 'print-resumed',
  stop: 'print-stopped',
} as const;

type Photo = { photo: Promise<Uint8Array<ArrayBuffer>>; doneAt: number };

type Reading = { at: number; shown: Promise<PrinterStatus>; failed: boolean };

/** Some printers want one connection that stays open, so all calls share it. */
type Link = {
  access: string;
  printer: Printer;
  reading?: Reading;
  photo?: Photo;
  /** The owner has a command on its way. */
  inHand?: boolean;
};

/** The printers at home. Only the owner adds them and sees or changes their address. */
export class Printers {
  private readonly links = new Map<string, Link>();

  /** The owner changes a print, so its new state is no news. Called before and after. */
  onControl: (printer: string, action: Control, file: string) => void = () => {};

  constructor(
    private readonly db: Db,
    private readonly profiles: Pick<Profiles, 'systemProfile' | 'machine'>,
    private readonly open: (access: Access) => Printer,
    private readonly audit: Audit,
  ) {}

  hasAny(): boolean {
    return this.stored().length > 0;
  }

  /** Everything slicer can talk to, for the owner to choose from. */
  connections(): ConnectionInfo[] {
    return CONNECTIONS.map((id) => ({ id, ...CONNECTION_INFO[id] }));
  }

  async list(): Promise<PrinterOverview[]> {
    return Promise.all(
      this.stored().map(async (stored) => {
        const { name, connection, profile, plate } = stored;
        const link = this.link(stored);
        const { space, moveRange } = await this.reach(stored);
        const shown = {
          ...{ name, connection, profile, plate },
          ...(space && { space }),
          ...(moveRange && { moveRange }),
        };
        try {
          const status = await this.recentStatus(link);
          return { ...shown, online: true as const, status };
        } catch (error) {
          if (!(error instanceof PrinterError)) throw error;
          return { ...shown, online: false as const, problem: error.message };
        }
      }),
    );
  }

  /**
   * Only to show. A print checks the printer itself. A printer that is off takes seconds to fail, so
   * its last answer stays until the next one is there. Otherwise all printers would wait for it.
   */
  private recentStatus(link: Link): Promise<PrinterStatus> {
    const last = link.reading;
    if (last && Date.now() - last.at < STATUS_MS) return last.shown;
    const status = link.printer.status();
    const reading: Reading = {
      ...{ at: Date.now(), shown: last?.failed ? last.shown : status, failed: !!last?.failed },
    };
    const settle = (failed: boolean) => Object.assign(reading, { shown: status, failed });
    status.then(
      () => settle(false),
      () => settle(true),
    );
    link.reading = reading;
    return reading.shown;
  }

  /** What the camera of a printer sees now, as JPEG. */
  async photo(name: string): Promise<Uint8Array<ArrayBuffer>> {
    const link = this.link(this.find(name));
    const last = link.photo;
    if (last && Date.now() - last.doneAt < PHOTO_MS) return last.photo;
    // Until it is there, `doneAt` lies in the future and everyone waits for the same one.
    const taken: Photo = { photo: link.printer.photo(), doneAt: Infinity };
    link.photo = taken;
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
    const link = this.link(this.find(name));
    link.inHand = true;
    try {
      await this.command(link, name, action, file);
    } finally {
      link.inHand = false;
    }
    this.audit.add(DONE[action], `${fileTitle(file)} on ${name}${by(askedBy)}`);
  }

  /**
   * Pauses or stops a print without the owner. Only `Guard` calls it, for a print that the owner allowed
   * it for. It never gets in the way of the owner.
   */
  async halt(name: string, action: 'pause' | 'stop', file: string): Promise<void> {
    const link = this.link(this.find(name));
    if (link.inHand) throw new PrinterError('The owner controls the printer right now');
    await this.command(link, name, action, file);
  }

  private async command(link: Link, name: string, action: Control, file: string): Promise<void> {
    this.onControl(name, action, file);
    try {
      await link.printer.control(action, file);
    } finally {
      // The next look has to show what happened.
      link.reading = undefined;
    }
    // Once more, because a look at the printer in the meantime still saw the old state.
    this.onControl(name, action, file);
  }

  /** Moves the head of a printer that does nothing else. Homes it first when it has to. */
  async move(name: string, to: Position, askedBy?: string): Promise<void> {
    requireOwner();
    const link = this.link(this.find(name));
    const range = await this.moveRange(name);
    try {
      await link.printer.move(to, range);
    } finally {
      link.reading = undefined;
    }
    this.audit.add('head-moved', `${name} to X ${to.x}, Y ${to.y}, Z ${to.z}${by(askedBy)}`);
  }

  /** What a print needs to know, and the printer itself. */
  async get(
    name: string,
  ): Promise<Pick<Stored, 'name' | 'profile' | 'plate'> & { device: Printer }> {
    const stored = this.find(name);
    const { profile, plate } = stored;
    return { name: stored.name, profile, plate, device: this.link(stored).printer };
  }

  /** Where the head of a printer can go. Refuses a printer that slicer cannot move. */
  async moveRange(name: string): Promise<MoveRange> {
    const stored = this.find(name);
    const { moveRange } = await this.reach(stored);
    if (moveRange) return moveRange;
    throw new RequestError(
      CONNECTION_INFO[stored.connection].canMove
        ? `The machine profile of ${name} does not tell how large it is`
        : `slicer cannot move the head of ${name}`,
    );
  }

  /** With the address, for the owner to edit. */
  config(name: string): PrinterConfig {
    requireOwner();
    return withoutSecret(this.find(name));
  }

  /**
   * Looks whether a printer that works with slicer answers there. It changes nothing on it. `name` is
   * the printer that the owner edits: what they left out is as before.
   */
  async test(
    access: Omit<NewPrinter, 'name' | 'profile' | 'plate'>,
    name?: string,
  ): Promise<Identity> {
    requireOwner();
    const before = name === undefined ? undefined : this.find(name);
    const connection = access.connection ?? before?.connection ?? 'creality';
    const known = before?.connection === connection ? before : undefined;
    const checked = checkAccess({
      ...{ connection, host: access.host },
      secret: access.secret ?? known?.secret,
      serial: access.serial ?? known?.serial,
    });
    const printer = this.open(checked);
    try {
      return await printer.identify();
    } finally {
      printer.close();
    }
  }

  async add({
    connection = 'creality',
    secret,
    serial,
    ...details
  }: NewPrinter): Promise<PrinterConfig> {
    requireOwner();
    const printer = {
      ...details,
      ...checkAccess({ connection, host: details.host, secret, serial }),
    };
    await this.checkProfile(printer);
    this.checkFree(printer);
    this.db.insert(printers).values(printer).run();
    this.audit.add('printer-added', printer.name);
    return withoutSecret(printer);
  }

  /** Changes the given details. Agents may only record that another build plate is on the printer. */
  async change(name: string, { plate, ...details }: Partial<NewPrinter>): Promise<void> {
    const onlyPlate = Object.keys(details).length === 0;
    if (!onlyPlate) requireOwner();
    const before = this.find(name);
    // Another connection needs its own secret. The old one must not go to another kind of printer.
    const same = (details.connection ?? before.connection) === before.connection;
    const merged = {
      ...before,
      ...(same ? {} : { secret: null, serial: null }),
      ...details,
      ...(plate && { plate }),
    };
    const after = onlyPlate ? merged : { ...merged, ...checkAccess(merged) };
    if (!onlyPlate) await this.checkProfile(after);
    this.checkFree(after, before);
    this.db.update(printers).set(after).where(eq(printers.name, name)).run();
    if (!onlyPlate) this.unlink(name);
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
    this.unlink(name);
    this.audit.add('printer-removed', name);
  }

  /** The name of a printer that a machine profile describes. */
  withProfile(profile: string): string | undefined {
    return this.stored().find((printer) => printer.profile === profile)?.name;
  }

  /** The plate on the printer with this machine profile, if all such printers have the same one. */
  async plateFor(profile: string): Promise<Plate | undefined> {
    const plates = new Set(
      this.stored()
        .filter((p) => p.profile === profile)
        .map((p) => p.plate),
    );
    return plates.size === 1 ? [...plates][0] : undefined;
  }

  private async reach({ connection, profile }: Stored) {
    const { space } = await this.profiles
      .machine(profile)
      // Someone deleted the profile on the disk. The printer still has a state to show.
      .catch(() => ({ space: undefined }));
    const moveRange: MoveRange | undefined =
      space && CONNECTION_INFO[connection].canMove
        ? { x: space.x, y: space.y, z: [MARGIN_MM, space.height - MARGIN_MM] }
        : undefined;
    return { space, moveRange };
  }

  private link(stored: Stored): Link {
    const { name, connection, host, secret, serial } = stored;
    const access = JSON.stringify([connection, host, secret, serial]);
    const known = this.links.get(name);
    if (known?.access === access) return known;
    known?.printer.close();
    const link = { access, printer: this.open({ connection, host, secret, serial }) };
    this.links.set(name, link);
    return link;
  }

  private unlink(name: string): void {
    this.links.get(name)?.printer.close();
    this.links.delete(name);
  }

  private async checkProfile({ connection, profile }: Stored): Promise<void> {
    const { vendor } = await this.profiles.machine(profile);
    if (connection === 'bambu' && vendor !== BAMBU_VENDOR) {
      throw new RequestError(`"${profile}" is not a machine profile for a Bambu Lab printer`);
    }
  }

  /** Two entries for one printer look like two printers, and a print to either of them starts it. */
  private checkFree(printer: Stored, before?: Stored): void {
    const { name } = printer;
    const others = this.stored().filter((other) => other.name !== before?.name);
    if (others.some((other) => other.name === name)) {
      throw new RequestError(`There is a printer "${name}" already`);
    }
    const same = others.find((other) => isSamePlace(other, printer));
    if (same && !(before && isSamePlace(before, printer))) {
      throw new RequestError(`"${same.name}" has this address already`);
    }
  }

  private find(name: string): Stored {
    const config = this.stored().find((printer) => printer.name === name);
    if (!config) throw new RequestError(`There is no printer "${name}"`);
    return config;
  }

  private stored(): Stored[] {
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

function withoutSecret({ secret, ...printer }: Stored): PrinterConfig {
  return { ...printer, hasSecret: !!secret };
}

/** Refuses what cannot be an address, and drops what the connection does not need. */
function checkAccess({ connection, host, secret, serial }: Access) {
  const info = CONNECTION_INFO[connection];
  const parts = /^[\w.-]+(?::(\d{1,5}))?$/.exec(host);
  const port = parts?.[1];
  if (!parts || (port && (!info.port || Number(port) > 65_535))) {
    const example = info.port ? `192.0.2.20 or 192.0.2.20:${info.port}` : '192.0.2.20';
    throw new RequestError(`Give only the address of the printer, like ${example}`);
  }
  if (info.secret?.required && !secret) {
    throw new RequestError(`${info.name} needs this: ${info.secret.name}`);
  }
  // It becomes a part of topics and names in the protocol.
  if (info.serial && !/^[A-Za-z0-9]{6,32}$/.test(serial ?? '')) {
    throw new RequestError('Give the serial number of the printer, letters and digits only');
  }
  return {
    ...{ connection, host },
    secret: (info.secret && secret) || null,
    serial: (info.serial && serial?.toUpperCase()) || null,
  };
}

/** One computer can run several printers with Klipper, each on a port of its own. */
function isSamePlace(a: Access, b: Access): boolean {
  const first = place(a);
  const second = place(b);
  if (first.host !== second.host) return false;
  return !first.port || !second.port || first.port === second.port;
}

function place({ connection, host }: Access) {
  const [name, port] = host.toLowerCase().split(':');
  return { host: name, port: port ?? CONNECTION_INFO[connection].port?.toString() };
}
