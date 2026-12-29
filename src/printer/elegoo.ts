import { basename } from 'node:path';
import {
  ask,
  type Control,
  Printer,
  PrinterError,
  type PrinterStatus,
  type PrintOptions,
  requireJpeg,
  TIMING,
  UPLOAD_MS,
} from './printer.ts';

/**
 * The Elegoo Centauri Carbon with its own firmware or OpenCentauri. It speaks SDCP over a WebSocket, see
 * https://github.com/OpenCentauri/OpenCentauri/blob/main/docs/software/api.md. Upload and start follow
 * Orca's ElegooLink.cpp. The Centauri Carbon 2 speaks something else.
 */

const COMMANDS = { status: 0, attributes: 1, start: 128, camera: 386 };
const CONTROL_COMMANDS: Record<Control, number> = { pause: 129, stop: 130, resume: 131 };

/** The numbers are those of the Centauri Carbon. Elegoo's resin printers use some for other things. */
const PRINT_STATES: Record<number, PrinterStatus['state']> = {
  0: 'idle',
  5: 'busy',
  6: 'paused',
  7: 'busy',
  8: 'stopped',
  9: 'finished',
  12: 'busy',
  14: 'failed',
};
const REFUSALS = [
  ...[
    '',
    'it is busy',
    'it does not find the file',
    'the file is damaged',
    'it cannot read the file',
  ],
  ...['the file does not fit this printer', 'it does not know the format'],
  'the file is for another printer',
];
const CHUNK = 1024 * 1024;
const MAX_PHOTO = 10 * 1024 * 1024;

type Status = {
  CurrentStatus?: number[] | number;
  TempOfNozzle?: number;
  TempTargetNozzle?: number;
  TempOfHotbed?: number;
  TempTargetHotbed?: number;
  /** Spelled like this by the firmware. */
  CurrenCoord?: string;
  PrintInfo?: {
    Status?: number;
    CurrentLayer?: number;
    TotalLayer?: number;
    CurrentTicks?: number;
    TotalTicks?: number;
    Progress?: number;
    Filename?: string;
    ErrorNumber?: number;
  };
};
type Attributes = { MachineName?: string; MainboardID?: string; CameraStatus?: number };
type Message = {
  Status?: Status;
  Attributes?: Attributes;
  Data?: {
    Cmd?: number;
    RequestID?: string;
    Data?: { Ack?: number };
    Status?: Status;
    Attributes?: Attributes;
  };
};

export class ElegooPrinter extends Printer {
  private about?: Promise<Attributes>;

  constructor(
    private readonly host: string,
    private readonly ports = { http: 80, webSocket: 3030, camera: 3031 },
    timing = TIMING,
  ) {
    super(timing);
  }

  async status(): Promise<PrinterStatus> {
    const { CameraStatus } = await this.attributes();
    const status = await this.converse(
      COMMANDS.status,
      {},
      (message) => message.Status ?? message.Data?.Status,
    );
    return readStatus(status, CameraStatus !== 0);
  }

  async photo(): Promise<Uint8Array<ArrayBuffer>> {
    await this.command(COMMANDS.camera, { Enable: 1 });
    // Not the address from the answer: this server only talks to the printer itself.
    const url = `http://${this.host}:${this.ports.camera}/video`;
    const response = await ask(url, {}, this.timing.replyMs);
    return requireJpeg(await firstJpeg(response));
  }

  protected async checkModel(): Promise<string> {
    this.about = undefined;
    const { MachineName = '' } = await this.attributes();
    // Its resin printers speak the same language and take other files.
    if (!/centauri carbon/i.test(MachineName) || /carbon\s*2/i.test(MachineName)) {
      throw new PrinterError(`This is ${MachineName || 'another device'}, not a Centauri Carbon`);
    }
    return MachineName;
  }

  /** In pieces of 1 MB, like Orca. The printer compares the whole file with its checksum. */
  protected async upload(gcodeFile: string, name: string): Promise<void> {
    const file = Bun.file(gcodeFile);
    const hasher = new Bun.CryptoHasher('md5');
    for await (const chunk of file.stream()) hasher.update(chunk);
    const checksum = hasher.digest('hex');
    const id = crypto.randomUUID().replaceAll('-', '');
    for (let offset = 0; offset < file.size; offset += CHUNK) {
      const form = new FormData();
      form.append('Check', '1');
      form.append('S-File-MD5', checksum);
      form.append('Offset', String(offset));
      form.append('Uuid', id);
      form.append('TotalSize', String(file.size));
      form.append('File', new Blob([await file.slice(offset, offset + CHUNK).bytes()]), name);
      const url = `http://${this.host}:${this.ports.http}/uploadFile/upload`;
      const response = await ask(url, { method: 'POST', body: form }, UPLOAD_MS);
      const answer = (await response.json().catch(() => undefined)) as
        | { code?: string }
        | undefined;
      if (!response.ok || answer?.code !== '000000') {
        throw new PrinterError(
          `The printer did not take the file (${answer?.code ?? response.status}). Nothing was started`,
        );
      }
    }
    // It is busy while it checks the file. `print` looks at the state again after this.
    await this.reports(({ state }) => state !== 'busy', 2 * this.timing.startMs);
  }

  protected start(name: string, { texturedPlate }: PrintOptions): Promise<void> {
    return this.command(COMMANDS.start, {
      Filename: `/local/${name}`,
      StartLayer: 0,
      Calibration_switch: 0,
      PrintPlatformType: texturedPlate ? 0 : 1,
      Tlp_Switch: 0,
    });
  }

  protected send(action: Control): Promise<void> {
    return this.command(CONTROL_COMMANDS[action], {});
  }

  private attributes(): Promise<Attributes> {
    if (!this.about) {
      const about = this.converse(
        COMMANDS.attributes,
        {},
        (message) => message.Attributes ?? message.Data?.Attributes,
      );
      this.about = about;
      about.catch(() => {
        if (this.about === about) this.about = undefined;
      });
    }
    return this.about;
  }

  private async command(command: number, data: object): Promise<void> {
    const { MainboardID } = await this.attributes();
    const ack = await this.converse(
      command,
      data,
      ({ Data }, id) =>
        Data?.Cmd === command && Data.RequestID === id ? Data.Data?.Ack : undefined,
      MainboardID,
    );
    if (ack !== 0) {
      throw new PrinterError(`The printer refused: ${REFUSALS[ack] ?? `answer ${ack}`}`);
    }
  }

  /**
   * Opens a connection, sends one command and reads until `pick` finds what it needs. The printer takes
   * only a few connections at a time, so none stays open.
   */
  private converse<T>(
    command: number,
    data: object,
    pick: (message: Message, id: string) => T | undefined,
    board = '',
  ): Promise<T> {
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    const socket = new WebSocket(`ws://${this.host}:${this.ports.webSocket}/websocket`);
    const fail = (reason: string) => reject(new PrinterError(`The printer ${reason}`));
    const timer = setTimeout(() => fail('did not answer in time'), this.timing.replyMs);
    const id = crypto.randomUUID().replaceAll('-', '');
    socket.onopen = () => {
      const content = {
        ...{ Cmd: command, Data: data, RequestID: id, MainboardID: board },
        ...{ TimeStamp: Math.floor(Date.now() / 1000), From: 1 },
      };
      const topic = `sdcp/request/${board}`;
      socket.send(JSON.stringify({ Id: id, Data: content, Topic: topic }));
    };
    socket.onerror = () => fail('cannot be reached');
    socket.onclose = () => fail('closed the connection');
    socket.onmessage = ({ data }) => {
      try {
        const picked = pick(JSON.parse(String(data)), id);
        if (picked !== undefined) resolve(picked);
      } catch {
        // Not JSON, like the answer to a ping.
      }
    };
    return promise.finally(() => {
      clearTimeout(timer);
      socket.close();
    });
  }
}

/** Reads a video of single JPEG pictures until the first one is there. */
async function firstJpeg(response: Response): Promise<Uint8Array<ArrayBuffer>> {
  let seen = Buffer.alloc(0);
  try {
    for await (const chunk of response.body ?? []) {
      seen = Buffer.concat([seen, chunk]);
      const start = seen.indexOf(Buffer.from([0xff, 0xd8]));
      const end = start === -1 ? -1 : seen.indexOf(Buffer.from([0xff, 0xd9]), start);
      if (end !== -1) return new Uint8Array(seen.subarray(start, end + 2));
      if (seen.length > MAX_PHOTO) break;
    }
  } catch {
    // It ended or took too long.
  }
  return new Uint8Array();
}

export function readStatus(raw: Status, camera: boolean): PrinterStatus {
  const { PrintInfo: print = {}, CurrentStatus = [] } = raw;
  const machine = [CurrentStatus].flat().filter((status) => status !== 0);
  const known = PRINT_STATES[print.Status ?? 0];
  // 1 is a print, whose heating and leveling have numbers of their own. The others are moves and tests.
  const state =
    machine.length === 0
      ? (known ?? 'idle')
      : machine.includes(1)
        ? known === undefined || known === 'idle'
          ? 'printing'
          : known
        : 'busy';
  const [x, y, z] = (raw.CurrenCoord ?? '').split(',').map(Number);
  const layer = print.CurrentLayer ?? 0;
  const totalLayers = print.TotalLayer ?? 0;
  const progress = print.Progress ?? (totalLayers ? (layer / totalLayers) * 100 : 0);
  return {
    state,
    ready: machine.length === 0 && ['idle', 'finished', 'failed', 'stopped'].includes(state),
    camera,
    errorCode: print.ErrorNumber ?? 0,
    file: basename(print.Filename ?? ''),
    progressPercent: Math.round(progress),
    layer,
    totalLayers,
    secondsLeft: Math.max(0, Math.round((print.TotalTicks ?? 0) - (print.CurrentTicks ?? 0))),
    nozzle: { temperature: raw.TempOfNozzle ?? 0, target: raw.TempTargetNozzle ?? 0 },
    bed: { temperature: raw.TempOfHotbed ?? 0, target: raw.TempTargetHotbed ?? 0 },
    ...(z !== undefined &&
      [x, y, z].every(Number.isFinite) && { position: { x: x ?? 0, y: y ?? 0, z } }),
    homed: false,
  };
}
