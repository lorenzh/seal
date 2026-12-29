import 'reflect-metadata';
import { webcrypto } from 'node:crypto';
import { createServer, type Server, type TLSSocket } from 'node:tls';
import * as x509 from '@peculiar/x509';
import mqtt from 'mqtt-packet';
import { BambuPrinter } from '../src/printer/bambu.ts';

export const SERIAL = '01S00C123400001';
export const ACCESS_CODE = '12345678';
const TIMING = { replyMs: 1_000, startMs: 500, pollMs: 20 };

type Pem = { key: string; cert: string };
export type Certificates = { authority: string; printer: Pem };

/** An authority of our own, and a certificate from it with the serial number, like Bambu Lab does. */
export async function certificates(serial = SERIAL): Promise<Certificates> {
  const signing = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const kind = { ...signing, publicExponent: new Uint8Array([1, 0, 1]), modulusLength: 2048 };
  const pair = () => webcrypto.subtle.generateKey(kind, true, ['sign', 'verify']);
  const [parent, own] = [await pair(), await pair()];
  const dates = { notBefore: new Date('2020-01-01'), notAfter: new Date('2049-01-01') };
  const crypto = webcrypto as Crypto;
  const authority = await x509.X509CertificateGenerator.createSelfSigned(
    {
      ...{ name: 'CN=Test CA', serialNumber: '01', keys: parent, signingAlgorithm: signing },
      ...{ ...dates, extensions: [new x509.BasicConstraintsExtension(true, undefined, true)] },
    },
    crypto,
  );
  const printer = await x509.X509CertificateGenerator.create(
    {
      ...{ subject: `CN=${serial}`, issuer: 'CN=Test CA', serialNumber: '02', ...dates },
      ...{ publicKey: own.publicKey, signingKey: parent.privateKey, signingAlgorithm: signing },
    },
    crypto,
  );
  const key = Buffer.from(await webcrypto.subtle.exportKey('pkcs8', own.privateKey));
  return {
    authority: authority.toString('pem'),
    printer: {
      cert: printer.toString('pem'),
      key: `-----BEGIN PRIVATE KEY-----\n${key.toString('base64')}\n-----END PRIVATE KEY-----\n`,
    },
  };
}

/**
 * Stands in for a Bambu Lab printer: MQTT, FTPS and the camera, all over TLS. Written after
 * OpenBambuAPI and ha-bambulab.
 */
export class FakeBambu {
  readonly uploads = new Map<string, Buffer>();
  readonly sent: string[] = [];
  readonly started: Record<string, unknown>[] = [];
  connections = 0;
  /** Every access code that someone sent. */
  readonly codes: string[] = [];
  ignores = false;
  /** What a printer without Developer Mode answers. */
  refusal = '';
  loses = false;
  report: Record<string, unknown> = {
    ...{ gcode_state: 'IDLE', mc_percent: 0, mc_remaining_time: 0, layer_num: 0 },
    ...{ total_layer_num: 0, print_error: 0, subtask_name: '', nozzle_temper: 25, bed_temper: 24 },
  };
  model = 'Bambu Lab A1';
  private readonly servers: Server[];
  private readonly sockets = new Set<TLSSocket>();
  private readonly watching = new Set<TLSSocket>();

  private constructor(
    private readonly certificates: Certificates,
    files: Pem,
  ) {
    const tls = certificates.printer;
    this.servers = [
      createServer(tls, (socket) => this.speakMqtt(this.keep(socket))),
      createServer(files, (socket) => this.speakFtp(this.keep(socket))),
      createServer(files, (socket) => this.film(this.keep(socket))),
    ];
  }

  /** `files` is what the upload and the camera show, when it is not the same. */
  static async start(certificates: Certificates, files = certificates.printer): Promise<FakeBambu> {
    const fake = new FakeBambu(certificates, files);
    await Promise.all(fake.servers.map(listen));
    return fake;
  }

  connect(accessCode = ACCESS_CODE, serial = SERIAL): BambuPrinter {
    const [mqttPort = 0, ftp = 0, camera = 0] = this.servers.map(portOf);
    const ports = { mqtt: mqttPort, ftp, camera };
    const { authority } = this.certificates;
    return new BambuPrinter('127.0.0.1', accessCode, serial, ports, TIMING, [authority]);
  }

  show(state: 'printing' | 'paused', file: string): void {
    this.tell({ gcode_state: state === 'printing' ? 'RUNNING' : 'PAUSE', subtask_name: file });
  }

  /** Changes the state and tells only the change, as the small printers do. */
  tell(changes: Record<string, unknown>): void {
    Object.assign(this.report, changes);
    for (const socket of this.watching)
      publish(socket, { print: { command: 'push_status', ...changes } });
  }

  /** Like a printer that is switched off and on. */
  drop(): void {
    for (const socket of this.sockets) socket.destroy();
  }

  stop(): void {
    this.drop();
    for (const server of this.servers) server.close();
  }

  private keep(socket: TLSSocket): TLSSocket {
    this.sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => {
      this.sockets.delete(socket);
      this.watching.delete(socket);
    });
    return socket;
  }

  private speakMqtt(socket: TLSSocket): void {
    this.connections++;
    const parser = mqtt.parser({ protocolVersion: 4 });
    socket.on('data', (chunk: Buffer) => parser.parse(chunk));
    parser.on('packet', (packet) => {
      if (packet.cmd === 'connect') {
        this.codes.push(String(packet.password));
        const known = packet.username === 'bblp' && String(packet.password) === ACCESS_CODE;
        send(socket, { cmd: 'connack', returnCode: known ? 0 : 5, sessionPresent: false });
        if (!known) socket.end();
      }
      if (packet.cmd === 'subscribe') {
        const topic = packet.subscriptions[0]?.topic;
        if (topic === `device/${SERIAL}/report`) this.watching.add(socket);
        send(socket, { cmd: 'suback', messageId: packet.messageId ?? 0, granted: [0] });
      }
      if (packet.cmd === 'pingreq') send(socket, { cmd: 'pingresp' });
      if (packet.cmd === 'publish') {
        if (packet.qos) send(socket, { cmd: 'puback', messageId: packet.messageId ?? 0 });
        if (packet.topic === `device/${SERIAL}/request`) {
          this.receive(socket, JSON.parse(String(packet.payload)));
        }
      }
    });
  }

  private receive(socket: TLSSocket, message: Record<string, Record<string, unknown>>): void {
    if (message.info?.command === 'get_version') {
      const module = [{ name: 'ota', product_name: this.model, sn: SERIAL }];
      publish(socket, { info: { command: 'get_version', module } });
    }
    if (message.pushing?.command === 'pushall') {
      publish(socket, { print: { command: 'push_status', ...this.report } });
    }
    const { print } = message;
    if (!print) return;
    const command = String(print.command);
    this.sent.push(command === 'project_file' ? 'start' : command);
    if (command === 'project_file') this.started.push(print);
    const { sequence_id } = print;
    const answer = this.refusal
      ? { result: 'failed', reason: this.refusal }
      : { result: 'success', reason: '' };
    publish(socket, { print: { command, sequence_id, ...answer } });
    if (this.refusal || this.ignores) return;
    if (command === 'project_file') {
      this.tell({ gcode_state: 'PREPARE', subtask_name: print.subtask_name });
    }
    if (command === 'pause') this.tell({ gcode_state: 'PAUSE' });
    if (command === 'resume') this.tell({ gcode_state: 'RUNNING' });
    if (command === 'stop') {
      // The error comes first and is gone soon, the state stays.
      this.tell({ print_error: 0x0300400c });
      this.tell({ gcode_state: 'FAILED' });
      this.tell({ print_error: 0 });
    }
  }

  private speakFtp(socket: TLSSocket): void {
    let known = false;
    let data: { server: Server; socket: Promise<TLSSocket> } | undefined;
    const reply = (text: string) => socket.write(`${text}\r\n`);
    reply('220 ready');
    const obey = async (line: string) => {
      const [, command = '', value = ''] = /^(\S+) ?(.*)$/.exec(line) ?? [];
      if (command === 'USER') return reply('331 password');
      if (command === 'PASS') {
        this.codes.push(value);
        known = value === ACCESS_CODE;
        return reply(known ? '230 ok' : '530 wrong');
      }
      if (!known) return reply('530 sign in first');
      if (['PBSZ', 'PROT', 'TYPE', 'STRU', 'OPTS'].includes(command)) return reply('200 ok');
      if (command === 'PASV') {
        const wanted = Promise.withResolvers<TLSSocket>();
        const server = createServer(this.certificates.printer, (s) => wanted.resolve(this.keep(s)));
        await listen(server);
        data = { server, socket: wanted.promise };
        const port = portOf(server);
        return reply(`227 Entering (127,0,0,1,${port >> 8},${port & 0xff})`);
      }
      if (command === 'STOR' && data) {
        const { server, socket: open } = data;
        reply('150 go on');
        const chunks: Buffer[] = [];
        const source = await open;
        source.on('data', (chunk: Buffer) => chunks.push(chunk));
        source.on('end', () => {
          const content = Buffer.concat(chunks);
          this.uploads.set(value, this.loses ? content.subarray(1) : content);
          source.end();
          server.close();
          reply('226 done');
        });
        return;
      }
      if (command === 'SIZE') return reply(`213 ${this.uploads.get(value)?.length ?? 0}`);
      return reply('502 unknown');
    };
    socket.on('data', async (chunk: Buffer) => {
      for (const line of chunk.toString().split('\r\n').filter(Boolean)) await obey(line);
    });
  }

  private film(socket: TLSSocket): void {
    socket.once('data', (packet: Buffer) => {
      const code = packet.subarray(48, 80).toString().replaceAll('\0', '');
      this.codes.push(code);
      if (packet.length !== 80 || code !== ACCESS_CODE) return socket.destroy();
      const picture = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 7, 0xff, 0xd9]);
      const head = Buffer.alloc(16);
      head.writeUInt32LE(picture.length, 0);
      const frame = Buffer.concat([head, picture]);
      socket.write(frame.subarray(0, 5));
      setTimeout(() => socket.write(frame.subarray(5)), 10);
    });
  }
}

function listen(server: Server): Promise<void> {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
}

function portOf(server: Server): number {
  const address = server.address();
  return typeof address === 'object' && address ? address.port : 0;
}

function send(socket: TLSSocket, packet: mqtt.Packet): void {
  if (!socket.destroyed) socket.write(mqtt.generate(packet));
}

function publish(socket: TLSSocket, content: object): void {
  const topic = `device/${SERIAL}/report`;
  const payload = JSON.stringify(content);
  send(socket, { cmd: 'publish', topic, payload, qos: 0, dup: false, retain: false });
}
