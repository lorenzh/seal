import { basename } from 'node:path';
import {
  createMcpHandler,
  hostHeaderValidationResponse,
  originValidationResponse,
} from '@modelcontextprotocol/server';
import { answerApi } from './api.ts';
import type { Core } from './core/core.ts';
import { RequestError } from './core/request-error.ts';
import { createMcpServer } from './mcp/server.ts';
import { PrinterError } from './printer/creality.ts';
import { webFile } from './web-files.ts';

/** Answers MCP calls and the web interface, and moves the files that are too large for MCP. */
export function createFetchHandler(core: Core, publicUrl: string, webDir?: string) {
  const url = publicUrl.replace(/\/+$/, '');
  const mcp = createMcpHandler(() => createMcpServer(core, url));
  // There is no login. This keeps websites from reaching the server through a visitor's browser.
  const hosts = [new URL(url).hostname, 'localhost', '127.0.0.1'];

  return async (request: Request): Promise<Response> => {
    const rejected =
      hostHeaderValidationResponse(request, hosts) ?? originValidationResponse(request, hosts);
    if (rejected) return rejected;

    const { pathname, searchParams } = new URL(request.url);
    try {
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
      if (
        webDir &&
        request.method === 'GET' &&
        !/^\/(api|models|jobs\/.*\/gcode)(\/|$)/.test(pathname)
      ) {
        return await webFile(webDir, pathname);
      }
      return Response.json({ error: 'Not found' }, { status: 404 });
    } catch (error) {
      if (error instanceof RequestError) {
        return Response.json({ error: error.message }, { status: 400 });
      }
      if (error instanceof PrinterError) {
        return Response.json({ error: error.message }, { status: 502 });
      }
      console.error(error);
      return Response.json({ error: 'The server failed. See its log' }, { status: 500 });
    }
  };
}
