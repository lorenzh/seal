/** Keeps cookies for one address like a browser does, and sends JSON like the web interface. */
export class Browser {
  readonly cookies = new Map<string, string>();

  constructor(
    private readonly send: (path: string, init: RequestInit) => Promise<Response>,
    readonly origin: string,
  ) {}

  async fetch(method: string, path: string, content?: object, headers: object = {}) {
    const response = await this.send(path, {
      method,
      redirect: 'manual',
      headers: {
        Host: new URL(this.origin).host,
        ...(method !== 'GET' && { Origin: this.origin }),
        ...(content && { 'Content-Type': 'application/json' }),
        ...(this.cookies.size && { Cookie: this.cookieHeader }),
        ...headers,
      },
      ...(content && { body: JSON.stringify(content) }),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [, name = '', value = ''] = /^([^=]+)=([^;]*)/.exec(cookie) ?? [];
      if (value && !/Max-Age=0/i.test(cookie)) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
    return response;
  }

  async json(method: string, path: string, content?: object) {
    const response = await this.fetch(method, path, content);
    return { status: response.status, body: JSON.parse(await response.text()) };
  }

  get cookieHeader(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }
}
