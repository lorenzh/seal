import { basename } from 'node:path';
import {
  createMcpHandler,
  hostHeaderValidationResponse,
  originValidationResponse,
} from '@modelcontextprotocol/server';
import { answerApi } from './api.ts';
import { BusyError } from './auth/owner.ts';
import { actAs, currentActor, ForbiddenError } from './core/actor.ts';
import { RequestError } from './core/request-error.ts';
import { actorOf, createLogin, forAgent, type Login, signInFirst } from './login.ts';
import { createMcpServer } from './mcp/server.ts';
import { PrinterError } from './printer/creality.ts';
import { webFile } from './web-files.ts';

/** Everything that needs a login. MCP has a gate of its own. All other paths are the pages of the web interface. */
const PRIVATE = /^\/(api|models|jobs\/.*\/gcode)(\/|$)/;

/**
 * Answers MCP calls and the web interface, and moves the files that are too large for MCP.
 * `addresses` are the ones people and agents use, the main one first.
 */
export function createFetchHandler(
  login: Login,
  addresses: [string, ...string[]],
  webDir?: string,
) {
  const { core, agents } = login;
  const urls = addresses.map((address) => new URL(address));
  /** The address a request came in on. A proxy in front has to pass the host name on. */
  const addressOf = (request: Request): string => {
    const host = request.headers.get('Host');
    return (urls.find((url) => url.host === host) ?? new URL(addresses[0])).origin;
  };
  const mcp = createMcpHandler(({ requestInfo }) => {
    const address = requestInfo ? addressOf(requestInfo) : new URL(addresses[0]).origin;
    const agent = currentActor();
    if (!agent || agent === 'owner') throw new Error('Only agents use MCP');
    return createMcpServer(
      core,
      (method, path, query = {}) => {
        const search = new URLSearchParams({
          ...query,
          key: agents.linkKey(agent.id, method, path),
        });
        return `${address}${path}?${search}`;
      },
      new URL(addresses[0]).origin,
    );
  });
  const answerLogin = createLogin(login);
  // Keeps websites from using the login of a visitor's browser.
  const hosts = [...urls.map((url) => url.hostname), 'localhost', '127.0.0.1'];

  /** Everything that only the owner and the agents may see. */
  const answerPrivate = async (request: Request): Promise<Response> => {
    const { pathname, searchParams } = new URL(request.url);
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
    return (await answerApi(core, request)) ?? notFound();
  };

  return async (request: Request): Promise<Response> => {
    const rejected =
      hostHeaderValidationResponse(request, hosts) ?? originValidationResponse(request, hosts);
    if (rejected) return rejected;

    const { pathname } = new URL(request.url);
    try {
      const origin = addressOf(request);
      const aboutLogin = await answerLogin(request, origin);
      if (aboutLogin) return aboutLogin;
      if (pathname === '/mcp') return await forAgent(login, request, origin, (r) => mcp.fetch(r));
      if (!PRIVATE.test(pathname)) {
        const isPage = webDir && request.method === 'GET';
        return isPage ? await webFile(webDir, pathname) : notFound();
      }
      const actor = await actorOf(login, request, origin);
      if (!actor) return signInFirst();
      return await actAs(actor, () => answerPrivate(request));
    } catch (error) {
      if (error instanceof RequestError) {
        return Response.json({ error: error.message }, { status: 400 });
      }
      if (error instanceof BusyError) {
        return Response.json({ error: error.message }, { status: 429 });
      }
      if (error instanceof ForbiddenError) {
        return Response.json({ error: error.message }, { status: 403 });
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
