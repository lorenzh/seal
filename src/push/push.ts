import { chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { generateVAPIDKeys, sendNotification } from 'web-push';
import { z } from 'zod';
import { RequestError } from '../core/request-error.ts';
import type { Db } from '../db/database.ts';
import { pushDevices } from '../db/schema.ts';

const MOST_DEVICES = 20;
const TIMEOUT_MS = 10_000;
/** Browsers use the service of their maker. The server sends nothing to any other address. */
const SERVICES = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /\.push\.apple\.com$/,
  /\.notify\.windows\.com$/,
];

const pushKeys = z.object({ publicKey: z.string(), privateKey: z.string() });

/** What `PushSubscription.toJSON()` returns in the browser. */
export const deviceAddress = z.object({
  endpoint: z.string().max(2_000),
  keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
});

export type Notice = { title: string; body: string; path: string; id: string; seconds: number };
type Send = typeof sendNotification;

/** Shows notifications on the devices of the owner. The only code that talks to push services. */
export class Push {
  /** A push service said that a device is gone, for example because slicer was installed again. */
  onLost: () => void = () => {};

  private constructor(
    private readonly db: Db,
    private readonly keys: z.infer<typeof pushKeys>,
    private readonly sendOne: Send,
  ) {}

  /** The keys tell push services that notifications come from this server. A device keeps to them. */
  static async open(db: Db, dataDir: string, send: Send = sendNotification): Promise<Push> {
    const file = join(dataDir, 'push-keys.json');
    if (!(await Bun.file(file).exists())) {
      await Bun.write(file, JSON.stringify(generateVAPIDKeys()), { mode: 0o600 });
      await chmod(file, 0o600);
    }
    return new Push(db, pushKeys.parse(await Bun.file(file).json()), send);
  }

  get publicKey(): string {
    return this.keys.publicKey;
  }

  /** `origin` is the address the device uses, for the push service to see who sends. */
  add({ endpoint, keys }: z.infer<typeof deviceAddress>, origin: string): void {
    const url = URL.canParse(endpoint) ? new URL(endpoint) : undefined;
    const known = SERVICES.some((service) => service.test(url?.hostname ?? ''));
    if (url?.protocol !== 'https:' || url.port || !known) {
      throw new RequestError('The notification service of this browser is not known');
    }
    const device = { endpoint, ...keys, origin, addedAt: new Date().toISOString() };
    this.db
      .insert(pushDevices)
      .values(device)
      .onConflictDoUpdate({ target: pushDevices.endpoint, set: { ...keys, origin } })
      .run();
    const all = this.db.select().from(pushDevices).orderBy(pushDevices.addedAt).all();
    for (const old of all.slice(0, Math.max(0, all.length - MOST_DEVICES))) {
      this.remove(old.endpoint);
    }
  }

  knows(endpoint: string): boolean {
    return !!this.db.select().from(pushDevices).where(eq(pushDevices.endpoint, endpoint)).get();
  }

  remove(endpoint: string): void {
    this.db.delete(pushDevices).where(eq(pushDevices.endpoint, endpoint)).run();
  }

  /** Sends to every device, or to one. Never fails: the web interface shows the same without it. */
  async send({ seconds, ...notice }: Notice, only?: string): Promise<void> {
    const devices = this.db.select().from(pushDevices).all();
    await Promise.all(
      devices
        .filter(({ endpoint }) => only === undefined || endpoint === only)
        .map(async ({ endpoint, p256dh, auth, origin }) => {
          try {
            await this.sendOne({ endpoint, keys: { p256dh, auth } }, JSON.stringify(notice), {
              vapidDetails: { subject: origin, ...this.keys },
              TTL: seconds,
              urgency: 'high',
              timeout: TIMEOUT_MS,
            });
          } catch (error) {
            const status = (error as { statusCode?: number }).statusCode;
            // The device turned notifications off or is gone.
            if (status === 404 || status === 410) {
              this.remove(endpoint);
              this.onLost();
            } else console.error(`A notification was not sent: ${status ?? error}`);
          }
        }),
    );
  }
}
