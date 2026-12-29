import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { connect as connectTls, type PeerCertificate, type TLSSocket } from 'node:tls';
import { Client as FtpClient } from 'basic-ftp';
import { connect as connectMqtt, type MqttClient } from 'mqtt';
import { bambuPackage } from '../orca/gcode.ts';
import {
  type Control,
  Printer,
  PrinterError,
  type PrinterStatus,
  reasonOf,
  requireJpeg,
  TIMING,
  UPLOAD_MS,
} from './printer.ts';

/**
 * Bambu Lab printers in the home network, without their cloud: commands and status over MQTT, files over
 * FTPS. https://github.com/Doridian/OpenBambuAPI and https://github.com/greghesp/ha-bambulab describe
 * both. Since 2025 the firmware takes commands from others only in Developer Mode.
 */

const USER = 'bblp';
const AUTHORITIES = readFileSync(join(import.meta.dir, 'bambu-ca.pem'), 'utf8')
  .split(/(?<=-----END CERTIFICATE-----)/)
  .filter((text) => text.includes('BEGIN'));

const STATES: Record<string, PrinterStatus['state']> = {
  IDLE: 'idle',
  // It heats up and levels.
  PREPARE: 'printing',
  SLICING: 'printing',
  RUNNING: 'printing',
  PAUSE: 'paused',
  FINISH: 'finished',
  FAILED: 'failed',
};
/** The `print_error` of a print that someone stopped. It is gone again after a few seconds. */
const STOPPED = 0x0300400c;

/** These want the file by its place on the memory card. */
const CARD_MODELS = ['A1', 'A1 mini', 'P1P', 'P1S', 'X1'];
/** These have a camera that sends pictures. The others send a video that needs a player. */
const PHOTO_MODELS = ['A1', 'A1 mini', 'A2L', 'P1P', 'P1S'];
/** The G-code from here has one nozzle. */
const SINGLE_NOZZLE = [...CARD_MODELS, 'A2L', 'P2S', 'H2S'];
/** What printers with older firmware call themselves, by `project_name` or the name of a part. */
const OLD_NAMES: Record<string, string> = {
  C11: 'P1P',
  C12: 'P1S',
  N1: 'A1 mini',
  N2S: 'A1',
  rv1126: 'X1',
  ap: 'X1',
};

/** Up to four AMS have four slots each, numbered through. An AMS HT counts from 128. */
const SLOTS = 16;
/** What it says instead of a slot. */
const OUTSIDE = 254;
const NO_FILAMENT = 255;
/** Nobody watches the camera any more. */
const CAMERA_IDLE_MS = 5_000;
const MAX_PHOTO = 10 * 1024 * 1024;

/** Without a type, the slot is empty. */
type Ams = { id?: string; tray?: { id?: string; tray_type?: string }[] };
type Report = {
  gcode_state?: string;
  mc_percent?: number;
  mc_remaining_time?: number;
  layer_num?: number;
  total_layer_num?: number;
  print_error?: number;
  subtask_name?: string;
  gcode_file?: string;
  nozzle_temper?: number;
  nozzle_target_temper?: number;
  bed_temper?: number;
  bed_target_temper?: number;
  ams?: { ams?: Ams[]; tray_now?: string };
};
type Module = { name?: string; project_name?: string; product_name?: string };
type Answer = { command?: string; sequence_id?: string; result?: string; reason?: string };

type Ports = { mqtt: number; ftp: number; camera: number };

type Session = {
  client: MqttClient;
  /** Everything the printer said so far. After the first report it sends only what changed. */
  report: Report;
  model: string;
  stopped: boolean;
  listeners: Set<() => void>;
  answers: Map<string, Answer>;
};

export class BambuPrinter extends Printer {
  private session?: Promise<Session>;
  private camera?: Camera;
  private sequence = 1;

  constructor(
    private readonly host: string,
    private readonly accessCode: string,
    private readonly serial: string,
    private readonly ports: Ports = { mqtt: 8883, ftp: 990, camera: 6000 },
    timing = TIMING,
    private readonly authorities = AUTHORITIES,
  ) {
    super(timing);
  }

  async status(): Promise<PrinterStatus> {
    const { report, model, stopped } = await this.open();
    return readStatus(report, PHOTO_MODELS.includes(model), stopped);
  }

  async photo(): Promise<Uint8Array<ArrayBuffer>> {
    const { model } = await this.open();
    if (!PHOTO_MODELS.includes(model)) {
      throw new PrinterError('slicer cannot use the camera of this printer');
    }
    if (!this.camera || this.camera.ended) {
      const { host, serial, accessCode, ports, timing } = this;
      const tls = { host, port: ports.camera, ...this.tls(serial) };
      this.camera = new Camera(tls, accessCode, timing.replyMs);
    }
    return this.camera.next();
  }

  override close(): void {
    this.camera?.end();
    const { session } = this;
    this.session = undefined;
    session?.then(
      ({ client }) => client.end(true),
      () => undefined,
    );
  }

  protected async checkModel(): Promise<string> {
    const { model } = await this.open();
    if (!SINGLE_NOZZLE.includes(model)) {
      throw new PrinterError(
        `slicer cannot print on a ${model || 'Bambu Lab printer of this kind'}`,
      );
    }
    return `Bambu Lab ${model}`;
  }

  /** The printer takes the G-code only in the package that `slice` puts next to it. */
  protected async upload(gcodeFile: string, name: string): Promise<void> {
    this.filament(await this.open());
    const file = bambuPackage(gcodeFile);
    if (!(await Bun.file(file).exists())) {
      throw new PrinterError('This job has no package for Bambu Lab printers. Slice it again');
    }
    const ftp = new FtpClient(this.timing.replyMs);
    const timer = setTimeout(() => ftp.close(), UPLOAD_MS);
    try {
      await ftp.access({
        ...{ host: this.host, port: this.ports.ftp, user: USER, password: this.accessCode },
        ...{ secure: 'implicit', secureOptions: this.tls(this.serial) },
      });
      await ftp.uploadFrom(file, packageName(name));
      if ((await ftp.size(packageName(name))) !== Bun.file(file).size) {
        throw new Error('the file did not arrive as a whole');
      }
    } catch (error) {
      const reason = reasonOf(error, this.host);
      throw new PrinterError(`The upload failed: ${reason}. Nothing was started`);
    } finally {
      clearTimeout(timer);
      ftp.close();
    }
  }

  protected async start(name: string): Promise<void> {
    const session = await this.open();
    const slot = this.filament(session);
    const place = CARD_MODELS.includes(session.model) ? 'file:///sdcard/' : 'ftp:///';
    await this.command('project_file', {
      ...{ param: 'Metadata/plate_1.gcode', url: `${place}${packageName(name)}` },
      ...{ project_id: '0', profile_id: '0', task_id: '0', subtask_id: '0', subtask_name: name },
      ...{ bed_type: 'auto', bed_leveling: true, auto_bed_leveling: 1, timelapse: false },
      ...{ flow_cali: false, extrude_cali_flag: 0, vibration_cali: false, layer_inspect: false },
      ...(slot === undefined
        ? { use_ams: false, ams_mapping: [0] }
        : { use_ams: true, ams_mapping: [slot] }),
    });
  }

  protected send(action: Control): Promise<void> {
    return this.command(action, { param: '' });
  }

  /** The slot of the AMS to print from, or undefined for the spool outside. */
  private filament({ report }: Session): number | undefined {
    const { ams, tray_now } = report.ams ?? {};
    if (!ams?.length || tray_now === undefined) return undefined;
    const loaded = Number(tray_now);
    if (loaded === OUTSIDE) return undefined;
    if (loaded >= 0 && loaded < SLOTS) return loaded;
    // slicer does not know which spool is in which slot, so it never picks between several.
    const [slot, ...others] = filled(ams);
    if (loaded === NO_FILAMENT && slot !== undefined && slot < SLOTS && !others.length) return slot;
    throw new PrinterError('Load the filament at the printer first. Nothing was started');
  }

  /** Sends a command and waits for the answer, if the printer gives one. */
  private async command(command: string, content: object): Promise<void> {
    const session = await this.open();
    const id = String(this.sequence++);
    const payload = JSON.stringify({ print: { sequence_id: id, command, ...content } });
    session.client.publish(`device/${this.serial}/request`, payload, { qos: 1 });
    const answer = await this.heard(session, () => session.answers.get(id));
    session.answers.delete(id);
    if (answer?.result && !/^success$/i.test(answer.result)) {
      throw new PrinterError(
        `The printer refused: ${answer.reason || answer.result}. Is its Developer Mode on?`,
      );
    }
  }

  /** Waits until a message brings what `find` looks for. Undefined when none does. */
  private heard<T>(session: Session, find: () => T | undefined): Promise<T | undefined> {
    const { promise, resolve } = Promise.withResolvers<T | undefined>();
    const look = () => {
      const found = find();
      if (found !== undefined || !session.client.connected) resolve(found);
    };
    session.listeners.add(look);
    const timer = setTimeout(() => resolve(undefined), this.timing.replyMs);
    look();
    return promise.finally(() => {
      clearTimeout(timer);
      session.listeners.delete(look);
    });
  }

  /**
   * One connection for all calls. A P1 or A1 gets slow when it has to send its full status often, and
   * it does that for every new connection.
   */
  private open(): Promise<Session> {
    if (!this.session) {
      const session = this.connect(() => {
        if (this.session === session) this.session = undefined;
      });
      this.session = session;
      session.catch(() => {
        if (this.session === session) this.session = undefined;
      });
    }
    return this.session;
  }

  private async connect(onClose: () => void): Promise<Session> {
    const client = connectMqtt({
      ...{ protocol: 'mqtts', host: this.host, port: this.ports.mqtt, ...this.tls(this.serial) },
      ...{ username: USER, password: this.accessCode, clientId: `slicer-${crypto.randomUUID()}` },
      ...{ reconnectPeriod: 0, connectTimeout: this.timing.replyMs, keepalive: 30 },
    });
    const session: Session = {
      ...{ client, report: {}, model: '', stopped: false },
      ...{ listeners: new Set(), answers: new Map() },
    };
    const tell = () => {
      for (const listener of [...session.listeners]) listener();
    };
    client.on('message', (_, payload) => {
      receive(session, payload);
      tell();
    });
    client.on('close', () => {
      onClose();
      tell();
    });
    try {
      await connected(client, this.host);
      await client.subscribeAsync(`device/${this.serial}/report`);
      const request = (content: object) =>
        client.publish(`device/${this.serial}/request`, JSON.stringify(content));
      request({ info: { sequence_id: '0', command: 'get_version' } });
      request({ pushing: { sequence_id: '0', command: 'pushall' } });
      const complete = await this.heard(session, () =>
        session.model && session.report.gcode_state !== undefined ? true : undefined,
      );
      if (!complete) throw new PrinterError('The printer did not send its status in time');
      return session;
    } catch (error) {
      client.end(true);
      throw error;
    }
  }

  /** Bambu Lab signed the certificate, and it carries the serial number of this printer. */
  private tls(serial: string) {
    return {
      ca: this.authorities,
      servername: serial,
      checkServerIdentity: (_: string, { subject }: PeerCertificate) =>
        subject?.CN === serial
          ? undefined
          : new Error('This is a Bambu Lab printer with another serial number'),
      // Some firmware never answers a hello of TLS 1.3.
      maxVersion: 'TLSv1.2' as const,
    };
  }
}

/** The slots with a spool in them. */
function filled(ams: Ams[]): number[] {
  return ams.flatMap(({ id, tray = [] }) =>
    tray.filter((t) => t.tray_type).map((t) => Number(id) * 4 + Number(t.id)),
  );
}

function packageName(name: string): string {
  return `${name}.3mf`;
}

function connected(client: MqttClient, host: string): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  let reason = 'The printer cannot be reached';
  client.on('connect', () => resolve());
  client.on('error', (error: Error & { code?: unknown }) => {
    // The codes of MQTT for a wrong name or password.
    if (error.code === 4 || error.code === 5) reason = 'The access code is wrong';
    else reason = `The printer cannot be reached: ${reasonOf(error, host)}`;
    reject(new PrinterError(reason));
  });
  client.on('close', () => reject(new PrinterError(reason)));
  return promise;
}

function receive(session: Session, payload: Buffer): void {
  let message: { print?: Report & Answer; info?: { module?: Module[] } };
  try {
    message = JSON.parse(payload.toString());
  } catch {
    return;
  }
  const { print, info } = message;
  if (info?.module) session.model = modelOf(info.module);
  if (!print) return;
  if (print.command !== 'push_status') {
    if (print.sequence_id && print.result) session.answers.set(print.sequence_id, print);
    return;
  }
  const { report } = session;
  const ams = print.ams && { ...report.ams, ...print.ams };
  Object.assign(report, print, ams && { ams });
  if (report.gcode_state !== 'FAILED') session.stopped = false;
  if (print.print_error === STOPPED) session.stopped = true;
}

/** Without `Bambu Lab` in front. */
export function modelOf(modules: Module[]): string {
  const product = modules.find(({ product_name }) => product_name?.startsWith('Bambu Lab '));
  if (product?.product_name) {
    const model = product.product_name.slice('Bambu Lab '.length);
    return model.startsWith('X1') ? 'X1' : model;
  }
  for (const { name = '', project_name = '' } of modules) {
    const model = OLD_NAMES[project_name] ?? OLD_NAMES[name];
    if (model) return model;
  }
  return 'printer that slicer does not know';
}

export function readStatus(report: Report, camera: boolean, stopped: boolean): PrinterStatus {
  const known = STATES[report.gcode_state ?? ''] ?? 'unknown';
  const state = known === 'failed' && stopped ? 'stopped' : known;
  const errorCode = report.print_error === STOPPED ? 0 : (report.print_error ?? 0);
  return {
    state,
    ready: ['idle', 'finished', 'failed', 'stopped'].includes(state) && errorCode === 0,
    camera,
    errorCode,
    // Bambu shows its errors like this.
    ...(errorCode && {
      problem:
        `error ${(errorCode >>> 16).toString(16).padStart(4, '0')}-${(errorCode & 0xffff).toString(16).padStart(4, '0')}`.toUpperCase(),
    }),
    file: basename(report.subtask_name || report.gcode_file || ''),
    progressPercent: report.mc_percent ?? 0,
    layer: report.layer_num ?? 0,
    totalLayers: report.total_layer_num ?? 0,
    secondsLeft: (report.mc_remaining_time ?? 0) * 60,
    nozzle: { temperature: report.nozzle_temper ?? 0, target: report.nozzle_target_temper ?? 0 },
    bed: { temperature: report.bed_temper ?? 0, target: report.bed_target_temper ?? 0 },
    homed: false,
  };
}

type TlsOptions = Parameters<typeof connectTls>[0];

/** Keeps the connection while someone looks. A new one for every picture would take too long. */
class Camera {
  ended = false;
  private readonly socket: TLSSocket;
  private seen: Buffer = Buffer.alloc(0);
  private waiting: PromiseWithResolvers<Uint8Array<ArrayBuffer>>[] = [];
  private idle?: Timer;

  constructor(
    options: TlsOptions,
    accessCode: string,
    private readonly replyMs: number,
  ) {
    this.socket = connectTls(options, () => this.socket.write(signIn(accessCode)));
    this.socket.on('data', (chunk: Buffer) => this.read(chunk));
    this.socket.on('error', () => this.end());
    this.socket.on('close', () => this.end());
  }

  /** The next picture that arrives. */
  next(): Promise<Uint8Array<ArrayBuffer>> {
    clearTimeout(this.idle);
    const wanted = Promise.withResolvers<Uint8Array<ArrayBuffer>>();
    this.waiting.push(wanted);
    const timer = setTimeout(() => this.end(), this.replyMs);
    return wanted.promise.finally(() => {
      clearTimeout(timer);
      clearTimeout(this.idle);
      this.idle = setTimeout(() => this.end(), CAMERA_IDLE_MS);
    });
  }

  end(): void {
    this.ended = true;
    clearTimeout(this.idle);
    this.socket.destroy();
    for (const { reject } of this.waiting.splice(0)) {
      reject(new PrinterError('The camera sent no picture. Is its live view on?'));
    }
  }

  /** Every picture has 16 bytes in front of it, which begin with its length. */
  private read(chunk: Buffer): void {
    this.seen = Buffer.concat([this.seen, chunk]);
    while (this.seen.length >= 16) {
      const length = this.seen.readUInt32LE(0);
      if (length > MAX_PHOTO) {
        this.end();
        return;
      }
      if (this.seen.length < 16 + length) return;
      const photo = new Uint8Array(this.seen.subarray(16, 16 + length));
      this.seen = this.seen.subarray(16 + length);
      for (const { resolve, reject } of this.waiting.splice(0)) {
        try {
          resolve(requireJpeg(photo));
        } catch (error) {
          reject(error);
        }
      }
    }
  }
}

function signIn(accessCode: string): Buffer {
  const packet = Buffer.alloc(80);
  packet.writeUInt32LE(0x40, 0);
  packet.writeUInt32LE(0x3000, 4);
  packet.write(USER, 16, 32, 'ascii');
  packet.write(accessCode, 48, 32, 'ascii');
  return packet;
}
