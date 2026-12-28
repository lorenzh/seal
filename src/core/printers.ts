import { z } from 'zod';
import { PLATES, type Plate } from '../orca/plates.ts';
import { type Printer, PrinterError, type PrinterStatus } from '../printer/creality.ts';
import type { Audit } from './audit.ts';
import { writeJson } from './json-file.ts';
import { RequestError } from './request-error.ts';

const printerSchema = z.strictObject({
  name: z.string().min(1),
  /** Address in the home network. Only this file sets it, so no agent can point it elsewhere. */
  host: z.string().regex(/^[\w.-]+$/),
  /** The machine profile that describes this printer. */
  profile: z.string().min(1),
  /** The build plate that is on the printer. */
  plate: z.enum(PLATES),
});

export type PrinterConfig = z.infer<typeof printerSchema>;

export type PrinterOverview = Omit<PrinterConfig, 'host'> &
  ({ online: true; status: PrinterStatus } | { online: false; problem: string });

/** How long a status stays good enough to show. Every reading opens a connection to the printer. */
const STATUS_MS = 5_000;

/** Everyone who watches gets the same picture, so that more viewers are no more work for the printer. */
const PHOTO_MS = 150;

type Photo = { photo: Promise<Uint8Array<ArrayBuffer>>; doneAt: number };

type Reading = { at: number; shown: Promise<PrinterStatus>; failed: boolean };

/** The printers listed in `printers.json` in the data volume. */
export class Printers {
  private readonly readings = new Map<string, Reading>();
  private readonly photos = new Map<string, Photo>();

  constructor(
    private readonly file: string,
    private readonly open: (host: string) => Printer,
    private readonly audit: Audit,
  ) {}

  async hasAny(): Promise<boolean> {
    return (await this.configs()).length > 0;
  }

  async list(): Promise<PrinterOverview[]> {
    const configs = await this.configs();
    return Promise.all(
      configs.map(async ({ host, ...config }) => {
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

  async get(name: string): Promise<PrinterConfig & { connection: Printer }> {
    const config = (await this.configs()).find((printer) => printer.name === name);
    if (!config) throw new RequestError(`There is no printer "${name}"`);
    return { ...config, connection: this.open(config.host) };
  }

  /** Records that another build plate is on the printer now. */
  async changePlate(name: string, plate: Plate): Promise<void> {
    await this.get(name);
    const configs = await this.configs();
    await writeJson(
      this.file,
      configs.map((printer) => (printer.name === name ? { ...printer, plate } : printer)),
    );
    this.audit.add('plate-changed', `${name}: ${plate}`);
  }

  /** The plate on the printer with this machine profile, if all such printers have the same one. */
  async plateFor(profile: string): Promise<Plate | undefined> {
    const plates = new Set(
      (await this.configs()).filter((p) => p.profile === profile).map((p) => p.plate),
    );
    return plates.size === 1 ? [...plates][0] : undefined;
  }

  /** Read every time, so that an edit works without a restart. */
  private async configs(): Promise<PrinterConfig[]> {
    const file = Bun.file(this.file);
    if (!(await file.exists())) return [];
    try {
      return z.array(printerSchema).parse(await file.json());
    } catch (error) {
      const reason = error instanceof z.ZodError ? z.prettifyError(error) : String(error);
      throw new RequestError(`printers.json in the data volume is not valid:\n${reason}`);
    }
  }
}
