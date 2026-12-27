import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { Core } from '../core/core.ts';
import type { Job } from '../core/jobs.ts';
import { RequestError } from '../core/request-error.ts';
import { OrcaError } from '../orca/cli.ts';
import { PROFILE_KINDS } from '../orca/data-dir.ts';
import { PLATES } from '../orca/plates.ts';

const JOB_WAIT_MS = 20_000;

const kind = z.enum(PROFILE_KINDS).describe('machine is a printer with its nozzle size');
const settingValue = z.union([z.string(), z.array(z.string())]);

/** Builds the MCP server for one request. `url` is where agents reach this server. */
export function createMcpServer(core: Core, url: string): McpServer {
  const upload = `curl --fail-with-body --data-binary @part.stl "${url}/models?name=part.stl"`;
  const server = new McpServer(
    { name: 'slicer-server', version: '0.1.0' },
    {
      instructions: `Slices STL files with OrcaSlicer and keeps the shared printer profiles.

To slice: upload the STL with \`${upload}\`, which returns the model id. Call slice, then get_job.
Ask the user which build plate is on the printer if you do not know. This server cannot print yet.`,
    },
  );

  server.registerTool(
    'list_profiles',
    {
      description:
        'Lists profiles of one kind, at most 100. Pass the printer to see only processes and filaments that fit it.',
      inputSchema: z.object({
        kind,
        printer: z.string().optional().describe('Name of a machine profile'),
        search: z.string().optional().describe('Part of the profile name'),
      }),
      annotations: { readOnlyHint: true },
    },
    ({ kind, printer, search }) => answer(() => core.profiles.list(kind, { printer, search })),
  );

  server.registerTool(
    'get_profile',
    {
      description:
        'Reads one profile with inherited values resolved by Orca, and the revision that save_profile needs.',
      inputSchema: z.object({ kind, name: z.string() }),
      annotations: { readOnlyHint: true },
    },
    ({ kind, name }) => answer(() => core.profiles.get(kind, name)),
  );

  server.registerTool(
    'save_profile',
    {
      description:
        'Creates or changes a user profile and records it as a commit. System profiles cannot be changed: create a profile that inherits one. Settings you leave out stay as they are. The first layer has its own temperature settings, which end in _initial_layer.',
      inputSchema: z.object({
        kind,
        name: z.string(),
        inherits: z.string().optional().describe('Parent profile. Required for a new profile'),
        settings: z
          .record(z.string(), settingValue.nullable())
          .describe('Orca settings to change, as strings. null goes back to the inherited value'),
        revision: z
          .string()
          .nullable()
          .describe('Revision from get_profile, or null to create a profile'),
        reason: z.string().describe('Why, for the commit message'),
      }),
    },
    (change) => answer(() => core.profiles.save(change)),
  );

  server.registerTool(
    'slice',
    {
      description: `Starts slicing an uploaded STL and returns the job. Upload first: ${upload}`,
      inputSchema: z.object({
        modelId: z.string().describe('Id returned by the upload'),
        printer: z.string().describe('Name of a machine profile'),
        process: z.string().describe('Name of a process profile'),
        filament: z.string().describe('Name of a filament profile'),
        plate: z
          .enum(PLATES)
          .describe(
            'Build plate on the printer. Decides the bed temperature. A smooth PEI plate is the High Temp Plate',
          ),
      }),
    },
    (request) => answer(async () => describeJob(await core.jobs.start(request), url)),
  );

  server.registerTool(
    'get_job',
    {
      description:
        "Reads a job: its status, then temperatures, print time, filament use and the G-code link, or Orca's error. Waits up to 20 seconds for a job that is not finished.",
      inputSchema: z.object({ id: z.string() }),
      annotations: { readOnlyHint: true },
    },
    ({ id }) => answer(async () => describeJob(await core.jobs.get(id, JOB_WAIT_MS), url)),
  );

  return server;
}

function describeJob(job: Job, url: string) {
  return job.status === 'done' ? { ...job, gcodeUrl: `${url}/jobs/${job.id}/gcode` } : job;
}

async function answer(call: () => Promise<unknown>) {
  try {
    const text = JSON.stringify(await call(), null, 2);
    return { content: [{ type: 'text' as const, text }] };
  } catch (error) {
    const expected = error instanceof RequestError || error instanceof OrcaError;
    if (!expected) console.error(error);
    const text = expected ? error.message : 'The server failed. See its log';
    return { content: [{ type: 'text' as const, text }], isError: true };
  }
}
