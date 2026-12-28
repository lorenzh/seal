import { basename } from 'node:path';
import {
  createMcpHandler,
  hostHeaderValidationResponse,
  originValidationResponse,
} from '@modelcontextprotocol/server';
import { answerApi } from './api.ts';
import { type Access, BusyError } from './core/access.ts';
import type { Core } from './core/core.ts';
import { RequestError } from './core/request-error.ts';
import { answerSession, isAllowed } from './login.ts';
import { createMcpServer } from './mcp/server.ts';
import { PrinterError } from './printer/creality.ts';
import { webFile } from './web-files.ts';

/** Everything that needs a login. All other paths are the pages of the web interface. */
const PRIVATE = /^\/(api|mcp|models|jobs\/.*\/gcode)(\/|$)/;

/**
 * Answers MCP calls and the web interface, and moves the files that are too large for MCP.
 * `addresses` are the ones people and agents use, the main one first.
 */
export function createFetchHandler(
  core: Core,
  access: Access,
  addresses: [string, ...string[]],
  webDir?: string,
) {
  const urls = addresses.map((address) => new URL(address));
  /** The address a request came in on. A proxy in front has to pass the host name on. */
  const addressOf = (request: Request): string => {
    const host = request.headers.get('Host');
    return (urls.find((url) => url.host === host) ?? new URL(addresses[0])).origin;
  };
  const mcp = createMcpHandler(({ requestInfo }) => {
    const address = requestInfo ? addressOf(requestInfo) : new URL(addresses[0]).origin;
    return createMcpServer(core, (method, path, query = {}) => {
      const search = new URLSearchParams({ ...query, key: access.linkKey(method, path) });
      return `${address}${path}?${search}`;
    });
  });
  // Keeps websites from using the login of a visitor's browser.
  const hosts = [...urls.map((url) => url.hostname), 'localhost', '127.0.0.1'];

  return async (request: Request): Promise<Response> => {
    const rejected =
      hostHeaderValidationResponse(request, hosts) ?? originValidationResponse(request, hosts);
    if (rejected) return rejected;

    const { pathname, searchParams } = new URL(request.url);
    try {
      if (pathname === '/api/session') {
        return await answerSession(access, request, addressOf(request).startsWith('https:'));
      }
      if (!PRIVATE.test(pathname)) {
        // Agents look for a sign-in service here. There is none, they use a token.
        const page = webDir && request.method === 'GET' && !pathname.startsWith('/.well-known/');
        return page ? await webFile(webDir, pathname) : notFound();
      }
      if (!(await isAllowed(access, request))) {
        return Response.json(
          { error: 'Sign in first' },
          { status: 401, headers: { 'WWW-Authenticate': 'Bearer', 'Cache-Control': 'no-store' } },
        );
      }
      if (pathname === '/mcp') return await mcp.fetch(request);
      if (pathname === '/models' && request.method === 'POST') {
        const body = new Response(request.body);
        return Response.json(await core.models.add(searchParams.get('name') ?? '', body), {
          status: 201,
        });
      }
      const modelId = /^\/models\/([^/]+)$/.exec(pathname)?.[1];
      if (modelId && request.method === 'GET') {
        return new Response(Bun.file(await core.models.file(modelId)), {
          headers: { 'Content-Type': 'model/stl' },
        });
      }
      const previewId = /^\/models\/([^/]+)\/preview\.png$/.exec(pathname)?.[1];
      if (previewId && request.method === 'GET') {
        return new Response(await core.models.preview(previewId), {
          headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400' },
        });
      }
      const jobId = /^\/jobs\/([^/]+)\/gcode$/.exec(pathname)?.[1];
      if (jobId && request.method === 'GET') {
        const file = await core.jobs.gcodeFile(jobId);
        const name = encodeURIComponent(basename(file));
        return new Response(Bun.file(file), {
          headers: {
            'Content-Type': 'text/x-gcode',
            'Content-Disposition': `attachment; filename*=UTF-8''${name}`,
          },
        });
      }
      const answer = await answerApi(core, request);
      if (answer) return answer;
      return notFound();
    } catch (error) {
      if (error instanceof RequestError) {
        return Response.json({ error: error.message }, { status: 400 });
      }
      if (error instanceof BusyError) {
        return Response.json({ error: error.message }, { status: 429 });
      }
      if (error instanceof PrinterError) {
        return Response.json({ error: error.message }, { status: 502 });
      }
      console.error(error);
      return Response.json({ error: 'The server failed. See its log' }, { status: 500 });
    }
  };
}

function notFound(): Response {
  return Response.json({ error: 'Not found' }, { status: 404 });
}
