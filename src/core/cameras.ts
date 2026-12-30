import { asc, eq } from 'drizzle-orm';
import type { Db } from '../db/database.ts';
import { cameras, printers } from '../db/schema.ts';
import { cameraPlace, isCameraUrl, takePhoto } from '../printer/camera.ts';
import { PrinterError } from '../printer/printer.ts';
import type { Area } from '../vision/area.ts';
import { requireOwner } from './actor.ts';
import type { Audit } from './audit.ts';
import { RequestError } from './request-error.ts';

/** Stands for the camera that is built into a printer. It has no entry of its own. */
export const IN_PRINTER = 'printer';
export const IN_PRINTER_NAME = 'From the printer';

/** Everyone who watches gets the same picture, so that more viewers are no more work for the camera. */
const PHOTO_MS = 150;

export type Photo = Uint8Array<ArrayBuffer>;

/** Takes the pictures of one camera, one after the other. */
export class Shutter {
  private last?: { photo: Promise<Photo>; doneAt: number };

  take(shoot: () => Promise<Photo>): Promise<Photo> {
    if (this.last && Date.now() - this.last.doneAt < PHOTO_MS) return this.last.photo;
    // Until it is there, `doneAt` lies in the future and everyone waits for the same one.
    const taken = { photo: shoot(), doneAt: Infinity };
    this.last = taken;
    const done = () => {
      taken.doneAt = Date.now();
    };
    taken.photo.then(done, done);
    return taken.photo;
  }
}

type Stored = typeof cameras.$inferSelect;

/** What the owner sees. Of the address only the host, because a password can be anywhere else in it. */
export type Camera = Pick<Stored, 'id' | 'name' | 'area' | 'areaLive'> & {
  place: string;
  /** The names of the printers that it watches. */
  printers: string[];
};
/** What the monitoring sees of a camera, and whether the live view shows only that too. */
export type Watched = { area: Area; areaLive: boolean };
export type NewCamera = { name: string; url: string } & Partial<Watched>;

/** Cameras next to the printers, like a webcam. Only the owner sees or changes them. */
export class Cameras {
  /** One for each address, so a changed one starts with a new picture. */
  private readonly shutters = new Map<string, { url: string; shutter: Shutter }>();

  constructor(
    private readonly db: Db,
    private readonly audit: Audit,
    private readonly shoot: (url: string) => Promise<Photo> = takePhoto,
  ) {}

  list(): Camera[] {
    requireOwner();
    const rows = this.db.select().from(cameras).orderBy(asc(cameras.position)).all();
    return rows.map((row) => this.shown(row));
  }

  add({ name, url, area, areaLive }: NewCamera): Camera {
    requireOwner();
    checkUrl(url);
    this.checkName(name);
    const [row] = this.db
      .insert(cameras)
      .values({ id: crypto.randomUUID(), name, url, area, areaLive })
      .returning()
      .all();
    this.audit.add('camera-added', name);
    return this.shown(row as Stored);
  }

  /** Changes the given details. */
  change(id: string, details: Partial<NewCamera>): Camera {
    requireOwner();
    const before = this.get(id);
    if (details.url !== undefined) checkUrl(details.url);
    if (details.name !== undefined) this.checkName(details.name, id);
    const after = { ...before, ...details };
    this.db.update(cameras).set(after).where(eq(cameras.id, id)).run();
    const renamed = after.name === before.name ? '' : `, before ${before.name}`;
    this.audit.add('camera-changed', `${after.name}${renamed}`);
    return this.shown(after);
  }

  /** Not while a printer uses it, so that nobody loses an eye on a print without noticing. */
  remove(id: string): void {
    requireOwner();
    const { name } = this.get(id);
    const used = this.printersWith(id);
    if (used.length) {
      throw new RequestError(`${name} watches ${used.join(' and ')}. Untick it there first`);
    }
    this.db.delete(cameras).where(eq(cameras.id, id)).run();
    this.shutters.delete(id);
    this.audit.add('camera-removed', name);
  }

  /** Takes a photo from an address before it is saved. Without one it is that of the camera `id`. */
  async test(url?: string, id?: string): Promise<Photo> {
    requireOwner();
    if (!url && id === undefined) throw new RequestError('Enter the address of the camera first');
    if (url) checkUrl(url);
    return this.shoot(url || addressOf(this.get(id ?? '')));
  }

  /** What it sees now, as JPEG. `Printers` decides who may ask. */
  async photo(id: string): Promise<Photo> {
    const url = addressOf(this.get(id));
    const known = this.shutters.get(id);
    const { shutter } = known?.url === url ? known : { shutter: new Shutter() };
    this.shutters.set(id, { url, shutter });
    return shutter.take(() => this.shoot(url));
  }

  /** For the server itself. */
  find(id: string): Pick<Stored, 'name' | 'area' | 'areaLive'> | undefined {
    const { name, area, areaLive } = cameras;
    const wanted = this.db.select({ name, area, areaLive }).from(cameras);
    return wanted.where(eq(cameras.id, id)).get();
  }

  private get(id: string): Stored {
    const row = this.db.select().from(cameras).where(eq(cameras.id, id)).get();
    if (!row) throw new RequestError('This camera is gone');
    return row;
  }

  /** Agents and the live view tell cameras apart by their name. */
  private checkName(name: string, id?: string): void {
    const same = (other: string) => other.toLowerCase() === name.toLowerCase();
    if (same(IN_PRINTER_NAME)) {
      throw new RequestError(
        `"${IN_PRINTER_NAME}" is the camera in a printer. Choose another name`,
      );
    }
    const rows = this.db.select().from(cameras).all();
    if (rows.some((row) => row.id !== id && same(row.name))) {
      throw new RequestError(`There is a camera "${name}" already`);
    }
  }

  private printersWith(id: string): string[] {
    const rows = this.db.select().from(printers).orderBy(asc(printers.position)).all();
    return rows.filter((printer) => printer.cameras.includes(id)).map(({ name }) => name);
  }

  private shown({ id, name, area, areaLive, url }: Stored): Camera {
    return { id, name, area, areaLive, place: cameraPlace(url), printers: this.printersWith(id) };
  }
}

function checkUrl(url: string): void {
  if (isCameraUrl(url)) return;
  throw new RequestError(
    'Give the whole address of the camera, like http://192.0.2.30:8080/snapshot',
  );
}

function addressOf({ name, url }: Stored): string {
  if (url) return url;
  // A backup has no addresses.
  throw new PrinterError(`Enter the address of the camera ${name} again`);
}
