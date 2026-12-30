import { PrinterError, requireJpeg } from './printer.ts';

/** A stream through another program first has to wait for a whole picture. */
const TIMEOUT_MS = 8_000;
const MOST_BYTES = 10_000_000;
const LONGEST_HEAD = 8_000;

const NO_PICTURE = 'The camera did not send a picture. The address has to lead to a JPEG or MJPEG';

/** Whether this can be the address of a camera. */
export function isCameraUrl(text: string): boolean {
  const url = URL.parse(text);
  return !!url?.hostname && ['http:', 'https:'].includes(url.protocol);
}

/** What the owner may see of the address. A password can be anywhere else in it. */
export function cameraPlace(address: string): string {
  return URL.parse(address)?.host ?? '';
}

/**
 * Takes one picture from a camera that is not a part of the printer, like a webcam. The address leads to a JPEG,
 * or to an endless stream of them, and then the first one counts. It may contain a password, so no error says
 * anything about it.
 */
export async function takePhoto(
  address: string,
  timeoutMs = TIMEOUT_MS,
): Promise<Uint8Array<ArrayBuffer>> {
  const url = new URL(address);
  const headers = new Headers({ Accept: 'image/jpeg, multipart/x-mixed-replace' });
  if (url.username || url.password) {
    headers.set('Authorization', `Basic ${btoa(utf8(login(url)))}`);
    [url.username, url.password] = ['', ''];
  }
  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(timeoutMs)]);
  try {
    // The request can carry a password, so it goes nowhere else.
    const response = await fetch(url, { headers, redirect: 'error', signal });
    if (!response.ok) throw new PrinterError(refusal(response.status));
    return requireJpeg(await read(response));
  } catch (error) {
    if (error instanceof PrinterError) throw error;
    throw new PrinterError(
      signal.aborted ? 'The camera did not answer in time' : 'The camera cannot be reached',
    );
  } finally {
    // A stream goes on for ever.
    stop.abort();
  }
}

function login({ username, password }: URL): string {
  try {
    return `${decodeURIComponent(username)}:${decodeURIComponent(password)}`;
  } catch {
    // A lone % is no code for a character.
    return `${username}:${password}`;
  }
}

/** `btoa` takes only bytes. */
function utf8(text: string): string {
  return String.fromCharCode(...new TextEncoder().encode(text));
}

function refusal(status: number): string {
  if (status === 401 || status === 403) return 'The camera refuses the user or the password';
  return `The camera answered with HTTP ${status}`;
}

async function read(response: Response): Promise<Uint8Array<ArrayBuffer>> {
  const isStream = /^multipart\//i.test(response.headers.get('Content-Type') ?? '');
  let bytes = Buffer.alloc(0);
  for await (const chunk of response.body ?? []) {
    bytes = Buffer.concat([bytes, chunk]);
    if (bytes.length > MOST_BYTES) throw new PrinterError('The picture of the camera is too large');
    const first = isStream ? firstPicture(bytes) : undefined;
    if (first) return new Uint8Array(first);
  }
  if (isStream) throw new PrinterError(NO_PICTURE);
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new PrinterError(NO_PICTURE);
  return new Uint8Array(bytes);
}

/** The first part of the stream, or nothing while it is not complete. */
function firstPicture(bytes: Buffer): Buffer | undefined {
  // Each part begins with a line that separates it from the others, then come its headers.
  const begin = bytes.indexOf('--');
  const end = bytes.indexOf('\r\n\r\n', begin);
  if (begin < 0 || end < 0) {
    if (bytes.length > LONGEST_HEAD) throw new PrinterError(NO_PICTURE);
    return undefined;
  }
  const [separator = '', ...headers] = bytes.toString('latin1', begin, end).split('\r\n');
  const from = end + 4;
  const length = /^content-length:\s*(\d+)/im.exec(headers.join('\n'))?.[1];
  const to = length ? from + Number(length) : bytes.indexOf(`\r\n${separator}`, from);
  return to >= from && to <= bytes.length ? bytes.subarray(from, to) : undefined;
}
