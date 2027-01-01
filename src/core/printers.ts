import { asc, eq } from 'drizzle-orm';
import type { Db } from '../db/database.ts';
import { guardedPrints, heatedPrinters, printers } from '../db/schema.ts';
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
  type Heat,
  HOTTEST,
  type Identity,
  type MoveRange,
  type Place,
  type Printer,
  PrinterError,
  type PrinterStatus,
  UnconfirmedError,
} from '../printer/printer.ts';
import { type Area, USUAL_AREA } from '../vision/area.ts';
import { requireOwner } from './actor.ts';
import type { Audit } from './audit.ts';
import {
  Cameras,
  IN_PRINTER,
  IN_PRINTER_NAME,
  type Photo,
  Shutter,
  type Watched,
} from './cameras.ts';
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

/** `camera` tells whether there is any, and `cameras` has the names of all that watch the printer. */
export type ShownStatus = PrinterStatus & {
  cameras: string[];
  /** By the name of a camera: the only part of its picture that the live view shows. */
  liveAreas?: Record<string, Area>;
};

/** One camera of a printer. */
export type View = {
  id: string;
  name: string;
  /** Whether it stands next to the printer and is not a part of it. */
  own: boolean;
} & Watched;

/** A camera that is a part of a printer. The owner only chooses the area for the monitoring. */
export type BuiltInCamera = {
  printer: string;
  /** Whether the owner ticked it at the printer. */
  used: boolean;
} & Watched;

/** What came from one camera: a photo, or why there is none. */
export type Shot = { camera: string } & ({ photo: Uint8Array<ArrayBuffer> } | { problem: string });

export type PrinterOverview = {
  name: string;
  connection: Connection;
  profile: string;
  plate: Plate;
  /** Where it can print. */
  space?: BuildSpace;
  /** Where its head can go. Missing when Seal cannot move it. */
  moveRange?: MoveRange;
  /** The highest temperatures that Seal sets while it does nothing. Missing when Seal cannot heat it. */
  heatLimits?: typeof HOTTEST;
} & ({ online: true; status: ShownStatus } | { online: false; problem: string });

/** How long a status stays good enough to show. Every reading can open a connection to the printer. */
const STATUS_MS = 5_000;

/** Every one costs a request for each photo of a check, and some seconds of light on the plate. */
export const MOST_CAMERAS = 3;

/** Keeps the nozzle away from the plate and its clips, and from the top. */
const MARGIN_MM = 5;

const DONE = {
  pause: 'print-paused',
  resume: 'print-resumed',
  stop: 'print-stopped',
} as const;

type Reading = { at: number; shown: Promise<PrinterStatus>; failed: boolean };

/** Some printers want one connection that stays open, so all calls share it. */
type Link = {
  access: string;
  printer: Printer;
  reading?: Reading;
  shutter: Shutter;
  /** How many commands of the owner are on their way. */
  inHand: number;
  commands: Set<{ action: Control; done: Promise<unknown> }>;
};

/** The printers at home. Only the owner adds them and sees or changes their address. */
export class Printers {
  private readonly links = new Map<string, Link>();

  /** The owner changes a print, so its new state is no news. Called before and after. */
  onControl: (printer: string, action: Control, file: string) => void = () => {};

  /** The owner paused or resumed a print. So nobody has to stop it for them. */
  onAnswer: (printer: string, file: string) => void = () => {};

  /** Throws when a printer has to stay as it is for now. */
  beforeChange: (printer: string) => void = () => {};
  private readonly followers: ((printer: string, name: string | undefined) => void)[] = [];

  constructor(
    private readonly db: Db,
    private readonly profiles: Pick<Profiles, 'systemProfile' | 'machine'>,
    private readonly open: (access: Access) => Printer,
    private readonly audit: Audit,
    private readonly cameras = new Cameras(db, audit),
  ) {}

  /** Called after a rename or removal commits, to update in-memory state. */
  onChanged(follow: (printer: string, name: string | undefined) => void): void {
    this.followers.push(follow);
  }

  hasAny(): boolean {
    return this.stored().length > 0;
  }

  /** Everything Seal can talk to, for the owner to choose from. */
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
          ...(CONNECTION_INFO[connection].canHeat && { heatLimits: HOTTEST }),
        };
        try {
          const status = this.withCameras(await this.recentStatus(link), stored);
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

  /** What a camera of a printer sees now, as JPEG. Without a name it is the first one. */
  async photo(name: string, camera?: string): Promise<Photo> {
    const stored = this.find(name);
    const all = this.viewsOf(stored);
    const wanted =
      camera === undefined
        ? (await this.usable(stored))[0]
        : all.find((view) => view.name === camera);
    if (wanted) return this.shoot(stored, wanted);
    throw new RequestError(
      camera === undefined ? `${name} has no camera` : `${name} has no camera "${camera}"`,
    );
  }

  /** One photo of every camera of a printer, or of a single one. Fails only when none of them works. */
  async photos(name: string, camera?: string): Promise<Shot[]> {
    if (camera !== undefined) return [{ camera, photo: await this.photo(name, camera) }];
    const stored = this.find(name);
    const views = await this.usable(stored);
    if (!views.length) throw new RequestError(`${name} has no camera`);
    const shots = await Promise.all(
      views.map(async (view): Promise<Shot> => {
        try {
          return { camera: view.name, photo: await this.shoot(stored, view) };
        } catch (error) {
          if (!(error instanceof PrinterError)) throw error;
          return { camera: view.name, problem: error.message };
        }
      }),
    );
    if (shots.some((shot) => 'photo' in shot)) return shots;
    throw new PrinterError(
      problemsOf(shots.map((shot) => [shot.camera, 'problem' in shot ? shot.problem : ''])),
    );
  }

  /** What a printer does right now, and which cameras watch it. */
  async status(name: string): Promise<ShownStatus> {
    const stored = this.find(name);
    return this.withCameras(await this.link(stored).printer.status(), stored);
  }

  /** The cameras that the owner chose for a printer, for the monitoring. The printer may be gone by now. */
  views(name: string): View[] {
    const printer = this.stored().find((one) => one.name === name);
    return printer ? this.viewsOf(printer) : [];
  }

  /** Chooses which cameras watch a printer. The connection to it stays as it is, also during a print. */
  chooseCameras(name: string, ids: string[]): void {
    requireOwner();
    const before = this.find(name);
    if (new Set(ids).size !== ids.length) throw new RequestError('Choose every camera only once');
    if (ids.length > MOST_CAMERAS) {
      throw new RequestError(`A printer can have up to ${MOST_CAMERAS} cameras`);
    }
    const views = ids.map((id) => this.view(id, before));
    if (views.some((view) => !view)) throw new RequestError('This camera is gone');
    if (ids.join() === before.cameras.join()) return;
    this.db.update(printers).set({ cameras: ids }).where(eq(printers.name, name)).run();
    const names = views.map((view) => view?.name).join(', ');
    this.audit.add('printer-changed', `${name}, cameras: ${names || 'none'}`);
  }

  /** The cameras in the printers, without the printers that say that they have none. */
  async builtInCameras(): Promise<BuiltInCamera[]> {
    requireOwner();
    const all = await Promise.all(
      this.stored().map(async (stored) => {
        const { name, area, areaLive, cameras } = stored;
        const shown = { printer: name, area, areaLive, used: cameras.includes(IN_PRINTER) };
        return (await this.hasBuiltIn(stored)) ? shown : undefined;
      }),
    );
    return all.filter((camera) => camera !== undefined);
  }

  /** What the built-in camera sees now, also when the owner did not tick it. */
  async testBuiltIn(name: string): Promise<Photo> {
    requireOwner();
    const { shutter, printer } = this.link(this.find(name));
    return shutter.take(() => printer.photo());
  }

  /** Chooses which part of the pictures of the built-in camera the monitoring sends, and who else gets only that. */
  changeBuiltIn(name: string, details: Partial<Watched>): void {
    requireOwner();
    const before = this.find(name);
    const { area, areaLive } = { ...before, ...details };
    if (Bun.deepEquals([area, areaLive], [before.area, before.areaLive])) return;
    this.db.update(printers).set({ area, areaLive }).where(eq(printers.name, name)).run();
    this.audit.add('printer-changed', `${name}, area of its camera`);
  }

  private shoot(stored: Stored, { id, own }: View): Promise<Photo> {
    if (own) return this.cameras.photo(id);
    const { shutter, printer } = this.link(stored);
    return shutter.take(() => printer.photo());
  }

  private view(id: string, { area, areaLive }: Watched): View | undefined {
    if (id === IN_PRINTER) return { id, name: IN_PRINTER_NAME, own: false, area, areaLive };
    const camera = this.cameras.find(id);
    return camera && { ...camera, id, own: true };
  }

  private viewsOf(stored: Stored): View[] {
    return stored.cameras.map((id) => this.view(id, stored)).filter((view) => view !== undefined);
  }

  /** Without the built-in camera when the printer says that it has none. */
  private async usable(stored: Stored): Promise<View[]> {
    const views = this.viewsOf(stored);
    if (!views.some(({ own }) => own) || views.every(({ own }) => own)) return views;
    const hasOne = await this.hasBuiltIn(stored);
    return views.filter(({ own }) => own || hasOne);
  }

  private hasBuiltIn(stored: Stored): Promise<boolean> {
    return this.recentStatus(this.link(stored)).then(
      ({ camera }) => camera,
      // Nobody knows. Then the photo says what is wrong.
      () => true,
    );
  }

  private withCameras(status: PrinterStatus, stored: Stored): ShownStatus {
    const views = this.viewsOf(stored).filter(({ own }) => own || status.camera);
    const cropped = views.filter(({ areaLive }) => areaLive).map(({ name, area }) => [name, area]);
    return {
      ...{ ...status, camera: views.length > 0, cameras: views.map(({ name }) => name) },
      ...(cropped.length && { liveAreas: Object.fromEntries(cropped) }),
    };
  }

  /**
   * Pauses, resumes or stops a print. `file` is what the owner saw printing, and `askedBy` the agent
   * that wanted it.
   */
  async control(name: string, action: Control, file: string, askedBy?: string): Promise<void> {
    requireOwner();
    const link = this.link(this.find(name));
    link.inHand++;
    try {
      await this.inOrder(link, action, () => this.command(link, name, action, file));
      if (action !== 'stop') this.onAnswer(name, file);
    } catch (error) {
      if (action !== 'stop' && error instanceof UnconfirmedError) this.onAnswer(name, file);
      throw error;
    } finally {
      link.inHand--;
    }
    this.audit.add(DONE[action], `${fileTitle(file)} on ${name}${by(askedBy)}`);
  }

  /**
   * Pauses or stops a print without the owner. Only `Guard` calls it, for a print that the owner allowed
   * it for. It never gets in the way of the owner. `begin` runs right before anything reaches the printer.
   */
  async halt(
    name: string,
    action: 'pause' | 'stop',
    file: string,
    begin: () => void = () => {},
  ): Promise<void> {
    const link = this.link(this.find(name));
    if (link.inHand) throw new PrinterError('The owner controls the printer right now');
    await this.inOrder(link, action, () => {
      begin();
      return this.command(link, name, action, file);
    });
  }

  /**
   * Keeps a resume apart from every other command, because a KE that gets a stop while it heats up to go on
   * hangs. A stop does not wait for a pause: in an emergency every second counts.
   */
  private async inOrder(link: Link, action: Control, send: () => Promise<void>): Promise<void> {
    for (;;) {
      const ahead = [...link.commands].filter(
        (other) => action === 'resume' || other.action === 'resume',
      );
      if (!ahead.length) break;
      await Promise.allSettled(ahead.map(({ done }) => done));
    }
    const done = send();
    const command = { action, done };
    link.commands.add(command);
    try {
      await done;
    } finally {
      link.commands.delete(command);
    }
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
  async move(name: string, to: Place, askedBy?: string): Promise<void> {
    requireOwner();
    const link = this.link(this.find(name));
    const range = await this.moveRange(name);
    try {
      await link.printer.move(to, range);
    } finally {
      link.reading = undefined;
    }
    this.audit.add('head-moved', `${name} to ${placeText(to)}${by(askedBy)}`);
  }

  has(name: string): boolean {
    return this.stored().some((printer) => printer.name === name);
  }

  /** A printer that Seal can heat. Refuses all others. */
  async heatable(name: string): ReturnType<Printers['get']> {
    const { connection } = this.find(name);
    if (CONNECTION_INFO[connection].canHeat) return this.get(name);
    throw new RequestError(`Seal cannot heat ${name}. Use the display of the printer`);
  }

  /**
   * Sets temperatures of a printer that does nothing. Only `Heating` calls it, which turns them off again. An
   * agent can only turn heaters off.
   */
  async heat(name: string, heat: Heat, own: Heat = {}): Promise<void> {
    if (Object.values(heat).some((degrees) => degrees !== 0)) requireOwner();
    const { device } = await this.heatable(name);
    try {
      await device.heat(heat, own);
    } finally {
      this.link(this.find(name)).reading = undefined;
    }
  }

  /** What a print needs to know, and the printer itself. */
  async get(
    name: string,
  ): Promise<Pick<Stored, 'name' | 'profile' | 'plate'> & { device: Printer }> {
    const stored = this.find(name);
    const { profile, plate } = stored;
    return { name: stored.name, profile, plate, device: this.link(stored).printer };
  }

  /** Where the head of a printer can go. Refuses a printer that Seal cannot move. */
  async moveRange(name: string): Promise<MoveRange> {
    const stored = this.find(name);
    const { moveRange } = await this.reach(stored);
    if (moveRange) return moveRange;
    throw new RequestError(
      CONNECTION_INFO[stored.connection].canMove
        ? `The machine profile of ${name} does not tell how large it is`
        : `Seal cannot move the head of ${name}`,
    );
  }

  /** With the address, for the owner to edit. */
  config(name: string): PrinterConfig {
    requireOwner();
    return withoutSecret(this.find(name));
  }

  /**
   * Looks whether a printer that works with Seal answers there. It changes nothing on it. `name` is
   * the printer that the owner edits: what they left out is as before.
   */
  async test(
    access: Pick<NewPrinter, 'host' | 'connection' | 'secret' | 'serial'>,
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
      cameras: [IN_PRINTER],
      area: USUAL_AREA,
      areaLive: false,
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
    if (!onlyPlate) {
      requireOwner();
      this.beforeChange(name);
    }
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
    // Once more, because a lot can happen while it reads the profile. Nothing waits from here on.
    if (!onlyPlate) this.beforeChange(name);
    // The owner may have chosen other cameras or another area in the meantime.
    const { cameras: _, area: __, areaLive: ___, ...row } = after;
    this.db.transaction((tx) => {
      // The address can change while we read the profile. A matching filename on a different
      // printer does not give Seal permission to stop it.
      const current = tx.select().from(printers).where(eq(printers.name, name)).get();
      if (!current) throw new RequestError(`There is no printer "${name}"`);
      const sameDevice =
        current.connection === after.connection &&
        current.serial === after.serial &&
        isSamePlace(current, after);
      if (
        !sameDevice &&
        tx.select().from(guardedPrints).where(eq(guardedPrints.printer, name)).get()
      ) {
        throw new RequestError(
          'Keep the address, connection type and serial number while the emergency pause is active',
        );
      }
      tx.update(printers).set(row).where(eq(printers.name, name)).run();
      if (after.name !== name) {
        // A leftover guard under the unused name belongs to an old printer.
        tx.delete(guardedPrints).where(eq(guardedPrints.printer, after.name)).run();
        tx.update(guardedPrints)
          .set({ printer: after.name })
          .where(eq(guardedPrints.printer, name))
          .run();
        tx.update(heatedPrinters)
          .set({ printer: after.name })
          .where(eq(heatedPrinters.printer, name))
          .run();
      }
      if (plate && plate !== before.plate)
        this.audit.add('plate-changed', `${after.name}: ${plate}`);
      if (!onlyPlate) {
        const renamed = after.name === name ? '' : `, before ${name}`;
        this.audit.add('printer-changed', `${after.name}${renamed}`);
      }
    });
    if (!onlyPlate) this.unlink(name);
    if (after.name !== name) this.tellChanged(name, after.name);
  }

  /** Forgets a printer. A print that runs on it goes on. */
  remove(name: string): void {
    requireOwner();
    this.find(name);
    this.beforeChange(name);
    this.db.transaction((tx) => {
      tx.delete(printers).where(eq(printers.name, name)).run();
      tx.delete(guardedPrints).where(eq(guardedPrints.printer, name)).run();
      tx.delete(heatedPrinters).where(eq(heatedPrinters.printer, name)).run();
      this.audit.add('printer-removed', name);
    });
    this.unlink(name);
    this.tellChanged(name, undefined);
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
    const printer = this.open({ connection, host, secret, serial });
    const link: Link = { access, printer, shutter: new Shutter(), inHand: 0, commands: new Set() };
    this.links.set(name, link);
    return link;
  }

  private tellChanged(printer: string, name: string | undefined): void {
    for (const follow of this.followers) follow(printer, name);
  }

  private unlink(name: string): void {
    this.links.get(name)?.printer.close();
    this.links.delete(name);
  }

  private async checkProfile({
    connection,
    profile,
  }: Pick<Stored, 'connection' | 'profile'>): Promise<void> {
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

/** Like `X 110, Z 50`, with only the axes that move. */
export function placeText(to: Place): string {
  return (['x', 'y', 'z'] as const)
    .filter((axis) => to[axis] !== undefined)
    .map((axis) => `${axis.toUpperCase()} ${to[axis]}`)
    .join(', ');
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

/** Why several cameras failed, in one text. */
export function problemsOf(problems: [camera: string, problem: string][]): string {
  const [[, first] = ['', '']] = problems;
  if (problems.every(([, problem]) => problem === first)) return first;
  return problems.map(([camera, problem]) => `${camera}: ${problem}`).join('. ');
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
