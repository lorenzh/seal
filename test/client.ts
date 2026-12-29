import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { openLogin } from '../src/auth/open.ts';
import { actAs } from '../src/core/actor.ts';
import { openCore } from '../src/core/core.ts';
import type { PrintRequest } from '../src/core/prints.ts';
import { createFetchHandler } from '../src/http.ts';
import type { Access } from '../src/printer/connections.ts';
import type { Printer } from '../src/printer/printer.ts';

export const URL_BASE = 'http://slicer.test:8765';
/** A second address, behind a proxy that adds HTTPS. */
export const PUBLIC_URL = 'https://slicer.example';
export const FIXTURES = join(import.meta.dir, 'fixtures');

/** Opens the server on a data directory and connects a real MCP client to it, without a socket. */
export async function connect(
  orcaHome: string,
  dataDir: string,
  openPrinter?: (access: Access) => Printer,
  webDir?: string,
  sendPush: Parameters<typeof openLogin>[3] = async () => {
    throw new Error('This test sends no notifications');
  },
  judge?: Parameters<typeof openCore>[3],
) {
  const core = await openCore(orcaHome, dataDir, openPrinter, judge);
  const login = await openLogin(core, dataDir, 0, sendPush);
  // Some tests open the same data again.
  const { length } = login.agents.list();
  const token = login.agents.addKey(length ? `Tester ${length + 1}` : 'Tester');
  const handle = createFetchHandler(login, [URL_BASE, PUBLIC_URL], webDir);
  /** Sends a request as nobody, with no login of any kind. */
  const anonymous = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (!headers.has('Host')) headers.set('Host', new URL(URL_BASE).host);
    return handle(new Request(new URL(path, URL_BASE).href, { ...init, headers }));
  };
  const request = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    return anonymous(path, { ...init, headers });
  };

  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', URL_BASE), {
      fetch: (url, init) => request(String(url), init),
    }),
  );

  /** Calls a tool and returns its JSON answer. Throws the message of a refused call. */
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    const [content] = result.content;
    const text = content?.type === 'text' ? content.text : '';
    if (result.isError) throw new Error(text);
    return JSON.parse(text);
  };

  const upload = async (file = 'bracket.stl', name = file) => {
    const response = await request(`/api/files?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      body: await Bun.file(join(FIXTURES, file)).bytes(),
    });
    return (await response.json()) as { id: string; name: string };
  };

  /** Calls a route of the web interface and returns the status and the JSON answer. */
  const api = async (method: string, path: string, content?: unknown) => {
    const response = await request(`/api${path}`, {
      method,
      ...(content !== undefined && {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(content),
      }),
    });
    return { status: response.status, body: JSON.parse(await response.text()) };
  };

  /** The two steps of the owner in the web interface. */
  const print = ({ confirmationCode, ...request }: PrintRequest & { confirmationCode?: string }) =>
    actAs('owner', () =>
      confirmationCode
        ? core.prints.start(request, confirmationCode)
        : core.prints.prepare(request),
    );

  return { client, ...login, anonymous, request, call, upload, api, print };
}
