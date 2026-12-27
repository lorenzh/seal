/** The caller asked for something that cannot be done. The message says what to change. */
export class RequestError extends Error {
  override name = 'RequestError';
}
