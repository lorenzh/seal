import { z } from 'zod';
import { AGENT_TOOL_NAMES } from './core/agent-tools.ts';
import { CALIBRATION_TESTS } from './core/calibration-tests.ts';
import type { Core } from './core/core.ts';
import { isMarkdown } from './core/library.ts';
import { MOST_CAMERAS } from './core/printers.ts';
import { RequestError } from './core/request-error.ts';
import { NOTICE_KINDS, PROBLEM_KINDS } from './core/settings.ts';
import { PLATES } from './orca/plates.ts';
import { CONNECTIONS } from './printer/connections.ts';
import { CONTROLS, HEATERS } from './printer/printer.ts';
import { sliceInput } from './slice-input.ts';
import { isArea, LEAST_PERCENT } from './vision/area.ts';

/** The JSON routes of the web interface. Like the MCP tools they only translate requests into core calls. */

const kind = z.enum(['machine', 'process', 'filament']);
const spoolDetails = z.strictObject({
  name: z.string().trim().min(1),
  filamentProfile: z.string().min(1),
  remainingGrams: z.number().min(0),
  color: z.string().optional(),
  note: z.string().optional(),
});
const percent = z.number().int().min(0).max(100);
const area = z
  .strictObject({ x: percent, y: percent, width: percent, height: percent })
  .refine(isArea, `The area has to be at least ${LEAST_PERCENT} % wide and high, in the picture`);
const printerDetails = z.strictObject({
  name: z.string().trim().min(1).max(60),
  host: z.string().trim().min(1).max(253),
  profile: z.string().min(1),
  plate: z.enum(PLATES),
  connection: z.enum(CONNECTIONS).optional(),
  secret: z.string().trim().max(200).optional(),
  serial: z.string().trim().max(40).optional(),
});
const cameraDetails = z.strictObject({
  name: z.string().trim().min(1).max(60),
  url: z.string().trim().max(1000),
  area: area.optional(),
  areaLive: z.boolean().optional(),
});
const builtInDetails = cameraDetails.pick({ area: true, areaLive: true });
const cameraAccess = z.strictObject({
  url: cameraDetails.shape.url.optional(),
  id: z.string().optional(),
  /** Instead of the others, for the camera in a printer. */
  printer: z.string().optional(),
});
const cameraChoice = z.strictObject({ cameras: z.array(z.string()).max(MOST_CAMERAS) });
const printerAccess = printerDetails
  .pick({ connection: true, host: true, secret: true, serial: true })
  .extend({ name: z.string().optional() });
const printControl = z.strictObject({ action: z.enum(CONTROLS), file: z.string().min(1) });
const settingValue = z.union([z.string(), z.array(z.string())]);
const profileChange = z.strictObject({
  inherits: z.string().optional(),
  settings: z.record(z.string(), settingValue.nullable()),
  revision: z.string().nullable(),
  reason: z.string(),
});
const printRequest = z.strictObject({
  jobId: z.string(),
  printer: z.string(),
  spoolId: z.string(),
  confirmationCode: z.string().optional(),
  guarded: z.boolean().optional(),
});

const settingsChange = z.strictObject({
  developer: z.boolean().optional(),
  monitoring: z
    .strictObject({
      on: z.boolean(),
      pause: z.boolean(),
      pauseFor: z.array(z.enum(PROBLEM_KINDS)).max(PROBLEM_KINDS.length),
      key: z.string().trim().max(300),
      photos: z.number().int().min(1).max(5),
      firstLayers: z.number().int().min(0).max(100),
      firstMinutes: z.number().int().min(1).max(120),
      laterMinutes: z.number().int().min(1).max(120),
    })
    .partial()
    .optional(),
  notifications: z.partialRecord(z.enum(NOTICE_KINDS), z.boolean()).optional(),
  cleanup: z.strictObject({ afterDays: z.number().int().min(0).max(3650) }).optional(),
  tools: z.partialRecord(z.enum(AGENT_TOOL_NAMES), z.boolean()).optional(),
});

const calibrationRequest = z.strictObject({
  filament: z.string(),
  test: z.enum(CALIBRATION_TESTS),
  printer: z.string(),
  process: z.string(),
});

const folderChange = z.strictObject({ name: z.string(), parentId: z.string().nullable() });
const fileChange = z.strictObject({ name: z.string(), folderId: z.string().nullable() });

type Call = { core: Core; id: string; name: string; query: URLSearchParams; request: Request };
type Route = [method: string, pattern: URLPattern, handle: (call: Call) => unknown];

const route = (method: string, pathname: string, handle: Route[2]): Route => [
  method,
  new URLPattern({ pathname: `/api${pathname}` }),
  handle,
];

const ROUTES: Route[] = [
  route('GET', '/printers', ({ core }) => core.printers.list()),
  route('POST', '/printers', async ({ core, request }) =>
    core.printers.add(await body(request, printerDetails)),
  ),
  route('POST', '/printers/test', async ({ core, request }) => {
    const { name, ...access } = await body(request, printerAccess);
    return core.printers.test(access, name);
  }),
  route('GET', '/printer-connections', ({ core }) => core.printers.connections()),
  route('GET', '/printers/:id', ({ core, id }) => core.printers.config(id)),
  route('PATCH', '/printers/:id', async ({ core, id, request }) => {
    await core.printers.change(id, await body(request, printerDetails.partial()));
    return {};
  }),
  route('DELETE', '/printers/:id', ({ core, id }) => {
    core.printers.remove(id);
    return {};
  }),
  route('POST', '/printers/:id/control', async ({ core, id, request }) => {
    const { action, file } = await body(request, printControl);
    await core.printers.control(id, action, file);
    return {};
  }),
  route('GET', '/printers/:id/photo', async ({ core, id, query }) =>
    picture(await core.printers.photo(id, query.get('camera') ?? undefined)),
  ),
  route('PUT', '/printers/:id/cameras', async ({ core, id, request }) => {
    core.printers.chooseCameras(id, (await body(request, cameraChoice)).cameras);
    return {};
  }),
  route('PATCH', '/printers/:id/built-in-camera', async ({ core, id, request }) => {
    core.printers.changeBuiltIn(id, await body(request, builtInDetails));
    return {};
  }),

  // Cameras next to the printers.
  route('GET', '/cameras', ({ core }) => core.cameras.list()),
  route('POST', '/cameras', async ({ core, request }) =>
    core.cameras.add(await body(request, cameraDetails)),
  ),
  route('POST', '/cameras/test', async ({ core, request }) => {
    const { url, id, printer } = await body(request, cameraAccess);
    return picture(
      printer === undefined
        ? await core.cameras.test(url, id)
        : await core.printers.testBuiltIn(printer),
    );
  }),
  route('GET', '/cameras/built-in', ({ core }) => core.printers.builtInCameras()),
  route('PATCH', '/cameras/:id', async ({ core, id, request }) =>
    core.cameras.change(id, await body(request, cameraDetails.partial())),
  ),
  route('DELETE', '/cameras/:id', ({ core, id }) => {
    core.cameras.remove(id);
    return {};
  }),

  // What Seal heats, and turning it off.
  route('GET', '/heaters', ({ core }) => core.heating.list()),
  route('POST', '/printers/:id/heat-off', async ({ core, id }) => {
    await core.heating.turnOff(id, HEATERS);
    return {};
  }),

  // The emergency pause.
  route('GET', '/guards', ({ core }) => core.guard.list()),
  route('POST', '/printers/:id/guard', async ({ core, id, request }) => {
    const { on, file } = await body(request, z.strictObject({ on: z.boolean(), file: z.string() }));
    if (on) await core.guard.turnOn(id, file);
    else core.guard.turnOff(id);
    return {};
  }),

  // What Seal sees when it looks at a print by itself.
  route('GET', '/inspections', ({ core, query }) =>
    core.inspections.list({
      printer: query.get('printer') ?? undefined,
      file: query.get('file') ?? undefined,
      before: query.get('before') ?? undefined,
      limit: query.get('limit') === '1' ? 1 : undefined,
    }),
  ),
  route('GET', '/inspections/prints', ({ core }) => core.inspections.prints()),
  route('POST', '/inspections', async ({ core, request }) =>
    core.inspections.lookNow(
      (await body(request, z.strictObject({ printer: z.string() }))).printer,
    ),
  ),
  route('POST', '/inspections/:id/again', ({ core, id }) => core.inspections.askAgain(id)),
  route('PATCH', '/inspections/:id', async ({ core, id, request }) => {
    const rating = z.strictObject({
      trouble: z.enum(['yes', 'harmless', 'no', 'unclear']).nullable(),
    });
    return core.inspections.rate(id, (await body(request, rating)).trouble);
  }),
  route(
    'GET',
    '/inspections/:id/photos/:name',
    async ({ core, id, name }) =>
      new Response(Bun.file(await core.inspections.photoFile(id, name)), {
        headers: { 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff' },
      }),
  ),

  route('GET', '/settings', ({ core }) => core.settings.show()),
  route('PATCH', '/settings', async ({ core, request }) =>
    core.settings.change(await body(request, settingsChange)),
  ),
  route('GET', '/diagnostics', ({ core }) => core.diagnostics.read()),

  route('GET', '/jobs', ({ core }) => core.jobs.list()),
  route('GET', '/jobs/:id', ({ core, id }) => core.jobs.get(id)),
  route('POST', '/jobs', async ({ core, request }) =>
    core.jobs.start(await body(request, sliceInput)),
  ),

  route('DELETE', '/jobs/:id', async ({ core, id }) => {
    await core.cleanup.removeJob(id);
    return {};
  }),

  route('GET', '/files', ({ core }) => core.library.list()),
  // The body is the file itself. Agents send it with the command from get_upload_command.
  route('POST', '/files', async ({ core, query, request }) => {
    const { body } = request;
    const [name, folder] = [query.get('name') ?? '', query.get('folder') || null];
    return Response.json(await core.library.add(name, new Response(body), folder), { status: 201 });
  }),
  route('PATCH', '/files/:id', async ({ core, id, request }) => {
    const { name, folderId } = await body(request, fileChange.partial());
    if (folderId !== undefined) core.library.move([id], folderId);
    return name === undefined ? core.library.get(id) : core.library.rename(id, name);
  }),
  route('DELETE', '/files/:id', async ({ core, id }) => {
    await core.cleanup.removeFile(id);
    return {};
  }),
  route('GET', '/files/:id/content', async ({ core, id }) => {
    const { name } = core.library.get(id);
    return new Response(Bun.file(await core.library.path(id)), {
      headers: {
        'Content-Type': contentType(name),
        // A file of someone else must never open as a page of this server. The app shows it itself.
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
        'Content-Security-Policy': "sandbox; default-src 'none'",
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }),

  route('POST', '/folders', async ({ core, request }) => {
    const { name, parentId } = await body(request, folderChange.partial({ parentId: true }));
    return core.library.addFolder(name, parentId);
  }),
  route('PATCH', '/folders/:id', async ({ core, id, request }) =>
    core.library.changeFolder(id, await body(request, folderChange.partial())),
  ),
  route('DELETE', '/folders/:id', async ({ core, id }) => {
    await core.cleanup.removeFolder(id);
    return {};
  }),

  route('GET', '/spools', ({ core }) => core.spools.list()),
  route('POST', '/spools', async ({ core, request }) =>
    core.spools.add(await body(request, spoolDetails)),
  ),
  route('PATCH', '/spools/:id', async ({ core, id, request }) =>
    core.spools.change(id, await body(request, spoolDetails.partial())),
  ),

  route('DELETE', '/spools/:id', async ({ core, id }) => {
    await core.cleanup.removeSpool(id);
    return {};
  }),

  route('GET', '/profiles/:id', ({ core, id, query }) =>
    core.profiles.list(kind.parse(id), {
      printer: query.getAll('printer'),
      search: query.get('search') ?? undefined,
    }),
  ),
  route('GET', '/profiles/:id/:name', ({ core, id, name }) =>
    core.profiles.get(kind.parse(id), name),
  ),
  route('PUT', '/profiles/:id/:name', async ({ core, id, name, request }) =>
    core.profiles.save({ ...(await body(request, profileChange)), kind: kind.parse(id), name }),
  ),
  route('DELETE', '/profiles/:id/:name', async ({ core, id, name }) => {
    await core.cleanup.removeProfile(kind.parse(id), name);
    return {};
  }),
  route('GET', '/profiles/:id/:name/history', ({ core, id, name }) =>
    core.profiles.history(kind.parse(id), name),
  ),

  route('GET', '/calibrations', ({ core, query }) =>
    core.calibrations.list(query.get('filament') ?? undefined),
  ),
  route('POST', '/calibrations', async ({ core, request }) =>
    core.calibrations.start(await body(request, calibrationRequest)),
  ),
  route('POST', '/calibrations/:id/result', async ({ core, id, request }) => {
    const { value } = await body(request, z.strictObject({ value: z.number() }));
    return core.calibrations.accept(id, value);
  }),
  route('POST', '/calibrations/:id/photos', async ({ core, id, request }) => {
    // Like JSON, a type that browsers do not send to another origin without asking.
    if (request.headers.get('Content-Type') !== 'image/jpeg') {
      throw new RequestError('Send the photo as JPEG');
    }
    return core.calibrations.addPhoto(id, new Uint8Array(await request.arrayBuffer()));
  }),
  route(
    'GET',
    '/calibrations/:id/photos/:name',
    async ({ core, id, name }) =>
      new Response(Bun.file(await core.calibrations.photoFile(id, name)), {
        headers: { 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff' },
      }),
  ),
  route('DELETE', '/calibrations/:id/photos/:name', ({ core, id, name }) =>
    core.cleanup.removeCalibrationPhoto(id, name),
  ),

  // Without a code it only checks, like the MCP tool.
  route('POST', '/prints', async ({ core, request }) => {
    const { confirmationCode, guarded, ...print } = await body(request, printRequest);
    return confirmationCode
      ? core.prints.start(print, confirmationCode, guarded)
      : core.prints.prepare(print);
  }),
];

/** Answers a request under `/api`, or returns undefined if there is no such route. */
export async function answerApi(core: Core, request: Request): Promise<Response | undefined> {
  const url = new URL(request.url);
  for (const [method, pattern, handle] of ROUTES) {
    if (request.method !== method) continue;
    const groups = pattern.exec({ pathname: url.pathname })?.pathname.groups;
    if (!groups) continue;
    try {
      const [id, name] = [decode(groups.id), decode(groups.name)];
      const result = await handle({ core, id, name, query: url.searchParams, request });
      if (result instanceof Response) return result;
      return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      if (error instanceof z.ZodError) throw new RequestError(z.prettifyError(error));
      throw error;
    }
  }
  return undefined;
}

function contentType(name: string): string {
  if (isMarkdown(name)) return 'text/markdown; charset=utf-8';
  return /\.pdf$/i.test(name) ? 'application/pdf' : 'model/stl';
}

function decode(part = ''): string {
  try {
    return decodeURIComponent(part);
  } catch {
    throw new RequestError('The address is not valid');
  }
}

/** What a camera sees now. It can be any program that sends this, so the browser must not guess the type. */
function picture(photo: Uint8Array<ArrayBuffer>): Response {
  return new Response(photo, {
    headers: {
      'Content-Type': 'image/jpeg',
      ...{ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    },
  });
}

async function body<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  // Browsers ask first before they send this type to another origin.
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) {
    throw new RequestError('Send JSON');
  }
  const value = await request.json().catch(() => {
    throw new RequestError('This is not valid JSON');
  });
  return schema.parse(value);
}
