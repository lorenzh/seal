import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// Codes of authenticator apps, RFC 6238 with the defaults that all apps know: SHA-1, 6 digits, 30 seconds.
const STEP_MS = 30_000;
const DIGITS = 6;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function newTotpSecret(): string {
  return randomBase32(32);
}

/** Every character holds 5 random bits. */
export function randomBase32(length: number): string {
  return Array.from(randomBytes(length), (byte) => BASE32[byte & 31]).join('');
}

/** The address behind the QR code. */
export function totpAddress(secret: string, account: string): string {
  const query = new URLSearchParams({ secret, issuer: 'slicer' });
  return `otpauth://totp/slicer:${encodeURIComponent(account)}?${query}`;
}

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', decodeBase32(secret)).update(counter).digest();
  const offset = (mac.at(-1) ?? 0) & 15;
  const number = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(number % 10 ** DIGITS).padStart(DIGITS, '0');
}

/**
 * The time step a code belongs to, or undefined. Allows clocks that are 30 seconds off. Remember the
 * step and pass it as `after`, so that nobody can use a code twice.
 */
export function totpStep(secret: string, code: string, after = 0): number | undefined {
  if (!/^\d{6}$/.test(code)) return undefined;
  const now = Math.floor(Date.now() / STEP_MS);
  return [now, now - 1, now + 1].find(
    (step) =>
      step > after && timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code)),
  );
}

function decodeBase32(text: string): Buffer {
  const bits = [...text].map((char) => BASE32.indexOf(char).toString(2).padStart(5, '0')).join('');
  return Buffer.from(bits.match(/.{8}/g)?.map((byte) => Number.parseInt(byte, 2)) ?? []);
}
