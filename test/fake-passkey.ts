import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest();

/** Does what a phone does with a passkey, without asking anyone for a fingerprint. */
export class FakePasskey {
  readonly id = randomBytes(16);
  private readonly keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });

  constructor(
    private readonly origin: string,
    /** Whether it says that it checked a fingerprint, face or PIN. */
    private readonly verifiesUser = true,
  ) {}

  register(challenge: string) {
    const { x = '', y = '' } = this.keys.publicKey.export({ format: 'jwk' });
    // CBOR by hand: {1: 2, 3: -7, -1: 1, -2: x, -3: y}
    const key = Buffer.concat([
      Buffer.from('a5010203262001215820', 'hex'),
      Buffer.from(x, 'base64url'),
      Buffer.from('225820', 'hex'),
      Buffer.from(y, 'base64url'),
    ]);
    const idLength = Buffer.from([0, this.id.length]);
    const data = Buffer.concat([this.state(0x40), Buffer.alloc(16), idLength, this.id, key]);
    // {"fmt": "none", "attStmt": {}, "authData": data}
    const attestation = Buffer.concat([
      Buffer.from('a363666d74646e6f6e656761747453746d74a068617574684461746158', 'hex'),
      Buffer.from([data.length]),
      data,
    ]);
    return this.answer({
      clientDataJSON: this.client('webauthn.create', challenge).toString('base64url'),
      attestationObject: attestation.toString('base64url'),
    });
  }

  signIn(challenge: string) {
    const client = this.client('webauthn.get', challenge);
    const state = this.state(0);
    const signature = sign('sha256', Buffer.concat([state, sha256(client)]), this.keys.privateKey);
    return this.answer({
      clientDataJSON: client.toString('base64url'),
      authenticatorData: state.toString('base64url'),
      signature: signature.toString('base64url'),
    });
  }

  private client(type: string, challenge: string): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin: this.origin }));
  }

  private state(flags: number): Buffer {
    const all = flags | 0x01 | (this.verifiesUser ? 0x04 : 0);
    return Buffer.concat([sha256(new URL(this.origin).hostname), Buffer.from([all, 0, 0, 0, 0])]);
  }

  private answer(response: object) {
    const id = this.id.toString('base64url');
    return { id, rawId: id, type: 'public-key', clientExtensionResults: {}, response };
  }
}
