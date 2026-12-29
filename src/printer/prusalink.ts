import { createHash, randomBytes } from 'node:crypto';
import {
  ask,
  type Control,
  Printer,
  PrinterError,
  type PrinterStatus,
  TIMING,
  UPLOAD_MS,
} from './printer.ts';

/**
 * PrusaLink, which the MK4, MINI, XL and CORE One have in their firmware, and the MK3 on a Raspberry Pi.
 * https://github.com/prusa3d/Prusa-Link-Web/blob/master/spec/openapi.yaml describes the requests, and
 * Prusa-Firmware-Buddy/lib/WUI has the server. It cannot move the head.
 */

const USER = 'maker';

const STATES: Record<string, PrinterStatus['state']> = {
  IDLE: 'idle',
  READY: 'idle',
  BUSY: 'busy',
  PRINTING: 'printing',
  PAUSED: 'paused',
  // It waits for someone at its display, for example because the filament ran out.
  ATTENTION: 'paused',
  FINISHED: 'finished',
  STOPPED: 'stopped',
  ERROR: 'failed',
};

type Status = {
  job?: { id: number; progress?: number; time_remaining?: number };
  printer?: {
    state?: string;
    temp_nozzle?: number;
    target_nozzle?: number;
    temp_bed?: number;
    target_bed?: number;
  };
};
type Job = { id: number; file?: { name?: string; display_name?: string } };
type Storage = { path: string; available?: boolean; read_only?: boolean };
type Challenge = { realm: string; nonce: string; opaque?: string; qop?: string };

export class PrusaLinkPrinter extends Printer {
  private readonly base: string;
  /** The last one the printer asked for. It takes answers to it for a while. */
  private challenge?: Challenge;
  private uses = 0;
  /** The job of the last status, so that a command reaches the print that was looked at. */
  private jobId?: number;
  private storage = '';

  constructor(
    host: string,
    private readonly password: string,
    timing = TIMING,
  ) {
    super(timing);
    this.base = `http://${host}`;
  }

  async status(): Promise<PrinterStatus> {
    const status = await this.json<Status>('GET', '/api/v1/status');
    const job = await this.json<Job>('GET', '/api/v1/job');
    this.jobId = job?.id;
    if (!status?.printer) throw new PrinterError('The printer sent no status');
    return readStatus(status, job);
  }

  async photo(): Promise<Uint8Array<ArrayBuffer>> {
    throw new PrinterError('slicer cannot use the camera of this printer');
  }

  protected async checkModel(): Promise<string> {
    const version = await this.json<{ text?: string }>('GET', '/api/version');
    if (!version?.text?.includes('PrusaLink')) {
      throw new PrinterError('This is another device, not a printer with PrusaLink');
    }
    return 'a printer with PrusaLink';
  }

  protected async upload(gcodeFile: string, name: string): Promise<void> {
    const found = await this.json<{ storage_list?: Storage[] }>('GET', '/api/v1/storage');
    const storage = found?.storage_list?.find((s) => s.available !== false && !s.read_only);
    if (!storage)
      throw new PrinterError('The printer has no place for the file. Is its USB drive in?');
    this.storage = storage.path.replace(/^\/|\/$/g, '');

    const file = Bun.file(gcodeFile);
    const headers = {
      'Content-Type': 'text/x.gcode',
      'Content-Length': String(file.size),
      'Print-After-Upload': '?0',
      // The name holds the id of the job, so this is the same file from an earlier print.
      Overwrite: '?1',
    };
    await this.request('PUT', this.filePath(name), { headers, body: file }, UPLOAD_MS);
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await Bun.sleep(this.timing.pollMs);
      const entry = await this.json<{ size?: number }>('GET', this.filePath(name)).catch(
        () => undefined,
      );
      if (entry?.size === file.size) return;
    }
    throw new PrinterError('The printer does not list the uploaded file. Nothing was started');
  }

  protected async start(name: string): Promise<void> {
    await this.request('POST', this.filePath(name));
  }

  protected async send(action: Control): Promise<void> {
    const job = `/api/v1/job/${this.jobId}`;
    await (action === 'stop'
      ? this.request('DELETE', job)
      : this.request('PUT', `${job}/${action}`));
  }

  private filePath(name: string): string {
    return `/api/v1/files/${this.storage}/${encodeURIComponent(name)}`;
  }

  /** Undefined when the printer has nothing to say, like about a job when it has none. */
  private async json<T>(method: string, path: string): Promise<T | undefined> {
    const response = await this.request(method, path);
    return response.status === 204
      ? undefined
      : ((await response.json().catch(() => undefined)) as T | undefined);
  }

  private async request(
    method: string,
    path: string,
    init: { headers?: Record<string, string>; body?: Blob } = {},
    timeoutMs = this.timing.replyMs,
  ): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const headers = {
        Accept: 'application/json',
        ...init.headers,
        ...(this.challenge && { Authorization: this.authorize(method, path, this.challenge) }),
      };
      const url = `${this.base}${path}`;
      const response = await ask(url, { ...init, method, headers }, timeoutMs);
      if (response.ok) return response;
      if (response.status === 401 && attempt === 0) {
        this.challenge = readChallenge(response.headers.get('WWW-Authenticate') ?? '');
        this.uses = 0;
        continue;
      }
      if (response.status === 401) throw new PrinterError('The password of PrusaLink is wrong');
      if (response.status === 409) throw new PrinterError('The printer cannot do that now');
      throw new PrinterError(`The printer did not answer ${path}: HTTP ${response.status}`);
    }
  }

  /** The answer to a digest challenge, RFC 7616. */
  private authorize(method: string, uri: string, challenge: Challenge): string {
    const { realm, nonce, opaque, qop } = challenge;
    const secret = md5(`${USER}:${realm}:${this.password}`);
    const what = md5(`${method}:${uri}`);
    const count = (++this.uses).toString(16).padStart(8, '0');
    const own = randomBytes(8).toString('hex');
    const response = qop
      ? md5(`${secret}:${nonce}:${count}:${own}:auth:${what}`)
      : md5(`${secret}:${nonce}:${what}`);
    return [
      `Digest username="${USER}", realm="${realm}", nonce="${nonce}", uri="${uri}"`,
      `response="${response}"`,
      ...(opaque === undefined ? [] : [`opaque="${opaque}"`]),
      ...(qop ? [`qop=auth, nc=${count}, cnonce="${own}"`] : []),
    ].join(', ');
  }
}

function readChallenge(header: string): Challenge {
  const values = Object.fromEntries(
    [...header.matchAll(/(\w+)=(?:"([^"]*)"|([^\s,]+))/g)].map(([, key = '', quoted, plain]) => [
      key.toLowerCase(),
      quoted ?? plain ?? '',
    ]),
  );
  const { realm, nonce, opaque, qop, algorithm = 'MD5' } = values;
  if (!/^digest /i.test(header) || !realm || !nonce || algorithm.toUpperCase() !== 'MD5') {
    throw new PrinterError('The printer wants a sign-in that slicer does not know');
  }
  return { realm, nonce, opaque, qop: qop?.split(/, ?/).includes('auth') ? 'auth' : undefined };
}

function md5(text: string): string {
  return createHash('md5').update(text).digest('hex');
}

export function readStatus({ job, printer = {} }: Status, details?: Job): PrinterStatus {
  const state = STATES[printer.state ?? ''] ?? 'unknown';
  const problem = printer.state === 'ATTENTION' ? 'it needs someone at its display' : undefined;
  return {
    state,
    ready: ['idle', 'finished', 'stopped'].includes(state),
    camera: false,
    errorCode: 0,
    ...(problem && { problem }),
    // `name` is a short one in capitals on the printers with their own firmware.
    file: details?.file?.display_name ?? details?.file?.name ?? '',
    progressPercent: Math.round(job?.progress ?? 0),
    layer: 0,
    totalLayers: 0,
    secondsLeft: job?.time_remaining ?? 0,
    nozzle: { temperature: printer.temp_nozzle ?? 0, target: printer.target_nozzle ?? 0 },
    bed: { temperature: printer.temp_bed ?? 0, target: printer.target_bed ?? 0 },
    homed: false,
  };
}
