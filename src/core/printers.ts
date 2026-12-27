import { z } from 'zod';
import { PLATES, type Plate } from '../orca/plates.ts';
import { type Printer, PrinterError, type PrinterStatus } from '../printer/creality.ts';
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

/** The printers listed in `printers.json` in the data volume. */
export class Printers {
  constructor(
    private readonly file: string,
    private readonly open: (host: string) => Printer,
  ) {}

  async list(): Promise<PrinterOverview[]> {
    const configs = await this.configs();
    return Promise.all(
      configs.map(async ({ host, ...config }) => {
        try {
          return { ...config, online: true as const, status: await this.open(host).status() };
        } catch (error) {
          if (!(error instanceof PrinterError)) throw error;
          return { ...config, online: false as const, problem: error.message };
        }
      }),
    );
  }

  async get(name: string): Promise<PrinterConfig & { connection: Printer }> {
    const config = (await this.configs()).find((printer) => printer.name === name);
    if (!config) throw new RequestError(`There is no printer "${name}"`);
    return { ...config, connection: this.open(config.host) };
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
