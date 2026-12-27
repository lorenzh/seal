import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { openCore } from '../src/core/core.ts';
import { createFetchHandler } from '../src/http.ts';
import type { Printer } from '../src/printer/creality.ts';

export const URL_BASE = 'http://slicer.test:8765';
export const FIXTURES = join(import.meta.dir, 'fixtures');

/** Opens the server on a data directory and connects a real MCP client to it, without a socket. */
export async function connect(
  orcaHome: string,
  dataDir: string,
  openPrinter?: (host: string) => Printer,
) {
  const handle = createFetchHandler(await openCore(orcaHome, dataDir, openPrinter), URL_BASE);
  const request = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (!headers.has('Host')) headers.set('Host', new URL(URL_BASE).host);
    return handle(new Request(new URL(path, URL_BASE).href, { ...init, headers }));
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
    const response = await request(`/models?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      body: await Bun.file(join(FIXTURES, file)).bytes(),
    });
    return (await response.json()) as { id: string; name: string };
  };

  return { client, request, call, upload };
}
