import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ForbiddenError } from '../core/actor.ts';
import { AGENT_TOOL_NAMES, type AgentTool, isDeleting } from '../core/agent-tools.ts';
import { CALIBRATION_TESTS } from '../core/calibration-tests.ts';
import type { Core } from '../core/core.ts';
import { listJobs } from '../core/job-list.ts';
import type { Job } from '../core/jobs.ts';
import { isMarkdown } from '../core/library.ts';
import type { Shot } from '../core/printers.ts';
import { RequestError } from '../core/request-error.ts';
import type { Asked } from '../core/requests.ts';
import { OrcaError } from '../orca/cli.ts';
import { PROFILE_KINDS } from '../orca/data-dir.ts';
import { CONTROLS, PrinterError } from '../printer/printer.ts';
import { sliceInput } from '../slice-input.ts';
import { GUIDES, readGuide, skills } from './guides.ts';

const WAIT_MS = 20_000;

const kind = z.enum(PROFILE_KINDS).describe('machine is a printer with its nozzle size');
const settingValue = z.union([z.string(), z.array(z.string())]);

/** Makes an address that works without a login for an hour, for this kind of request only. */
type MakeLink = (method: string, path: string, query?: Record<string, string>) => string;

/** Builds the MCP server for one request. `pages` is the address where the user opens Seal. */
export function createMcpServer(core: Core, link: MakeLink, pages: string): McpServer {
  const allowed = core.settings.get().tools;
  const missing = AGENT_TOOL_NAMES.filter((name) => !allowed[name]);
  const [off, kept] = [missing.filter((name) => !isDeleting(name)), missing.filter(isDeleting)];
  const server = new McpServer(
    { name: 'seal', version: '0.1.0' },
    {
      extensions: [skills],
      instructions: `The user's own 3D printing server: slices STL files with OrcaSlicer, and knows their printers, filament spools and profiles.

Use it when the user wants to 3D print or slice something, asks how a print is going or what filament is
left, wants to change or calibrate print settings, or wants to sort their models and documents. It does not make or edit models: bring a finished STL
file, in millimeters.

The steps below are the short form. Before you calibrate, judge a photo of a test print, print a model or add
a spool, always load the skill of this server for it. When you see no such skill, call read_guide.

Before slicing: list_printers gives the machine profile, build plate and state, list_spools the filament
that is there and its profile. Do not guess profile names, and ask the user when several spools fit.
To slice: call get_upload_command and run it, which returns the model id. Call slice, then get_job. Tell the
user the print time and the filament use.
The models and documents of the user are in projects and folders: list_files shows them, and a model there
slices without another upload. Upload into the project where it belongs. A project can hold documents with
instructions, for example how to print or assemble its parts. Read those with get_file before you slice for it.
Sort files with save_folder, move_files and rename_file.
Delete only what the user asked you to delete, and say before what goes with it. Nothing brings it back.
To turn, scale or copy models or print several together, pass them to slice as objects.
For other infill, support, speed or a pause in one print, pass settings, speed and pauses to slice. The
profile stays as it is.
To print an earlier job again: find it with list_jobs. You do not need to slice it again.
To print: call start_print and give the user the link from its answer. The print starts only when the user
confirms it there. get_print_request waits for that and tells how it went.
To pause, resume or stop a print: call control_printer. To move the head or to heat a printer that does
nothing: move_position and set_temperature. They ask the user in the same way, and get_control_request tells
what became of it. Turn heaters off with 0 when you are done, which needs no yes.
To watch a print for the user: load the skill watch-print. When something goes wrong, emergency_pause pauses
a print at once, if the user turned that on for this print. get_checks shows what Seal's own monitoring saw.
To change settings: save_profile changes them for every later print, so do it only when the user wants that.
To calibrate a filament: start_calibration slices a test print, which prints like any other job. The user
adds photos in the web interface or gives them to you: send those as JPEG without location data with
the command from get_upload_command. Look at them with get_calibration, call suggest_calibration, and save the value with accept_calibration.${
        kept.length
          ? `

You do not have these tools: ${kept.join(', ')}. The user deletes that in the web interface, or
turns the tool on in the settings of Seal, under MCP.`
          : ''
      }${
        off.length
          ? `

The user turned off these tools in the settings of Seal, under MCP: ${off.join(', ')}. Work without them, also
where a step or a skill names them. When that does not go, tell the user which one is missing.`
          : ''
      }`,
    },
  );
  /** Adds a tool. One that the owner turned off is not listed, and refuses calls. */
  const addTool = ((...args: Parameters<typeof server.registerTool>) => {
    const tool = server.registerTool(...args);
    if (!allowed[args[0] as AgentTool]) tool.disable();
    return tool;
  }) as typeof server.registerTool;

  addTool(
    'read_guide',
    {
      description:
        'Reads how to guide the user through a task: calibrate a filament, read the photos of a test print, print a model, or add a spool. Read it before the task, unless you loaded the skill of the same name.',
      inputSchema: z.object({ guide: z.enum(GUIDES) }),
      annotations: { readOnlyHint: true },
    },
    async ({ guide }) => ({ content: [{ type: 'text' as const, text: await readGuide(guide) }] }),
  );

  addTool(
    'list_profiles',
    {
      description:
        'Lists profiles of one kind, at most 100. One with a problem cannot be used, and it says why. Pass the printer to see only processes and filaments that fit it.',
      inputSchema: z.object({
        kind,
        printer: z.string().optional().describe('Name of a machine profile'),
        search: z.string().optional().describe('Part of the profile name'),
      }),
      annotations: { readOnlyHint: true },
    },
    ({ kind, printer, search }) => answer(() => core.profiles.list(kind, { printer, search })),
  );

  addTool(
    'get_profile',
    {
      description:
        'Reads one profile with inherited values resolved by Orca, and the revision that save_profile needs.',
      inputSchema: z.object({ kind, name: z.string() }),
      annotations: { readOnlyHint: true },
    },
    ({ kind, name }) => answer(() => core.profiles.get(kind, name)),
  );

  addTool(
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

  addTool(
    'get_upload_command',
    {
      description:
        'Returns the curl command that uploads an STL, PDF or Markdown file to the library of the user, or a photo when you pass a calibration. It needs no login and works for one hour. Put your file after the @. The answer of an STL has the id that slice needs. Look with list_files first whether the model is there already.',
      inputSchema: z.object({
        name: z.string().optional().describe('File name like bracket.stl or assembly.pdf'),
        folderId: z
          .string()
          .optional()
          .describe('Project or folder from list_files. Leave it out for no project'),
        calibrationId: z.string().optional().describe('Upload a JPEG photo to this calibration'),
      }),
      annotations: { readOnlyHint: true },
    },
    ({ name = 'part.stl', folderId, calibrationId }) =>
      answer(async () => {
        if (calibrationId === undefined) {
          if (folderId) core.library.find({ folderId, limit: 0 });
          const to = link('POST', '/api/files', { name, ...(folderId && { folder: folderId }) });
          return { command: `curl --fail-with-body --data-binary @your-file '${to}'` };
        }
        const { id } = await core.calibrations.get(calibrationId);
        const to = link('POST', `/api/calibrations/${id}/photos`);
        const type = "-H 'Content-Type: image/jpeg'";
        return { command: `curl --fail-with-body ${type} --data-binary @photo.jpg '${to}'` };
      }),
  );

  const folderId = z
    .string()
    .nullable()
    .describe('Project or folder from list_files. null is none');

  addTool(
    'list_files',
    {
      description:
        'Lists all projects and folders, and the models (STL) and documents (PDF, Markdown) of the user with their place. A model slices with its id as modelId.',
      inputSchema: z.object({
        folderId: z.string().optional().describe('Only the files right in this project or folder'),
        search: z.string().optional().describe('Part of the file name'),
        limit: z.number().int().min(1).max(500).default(100),
      }),
      annotations: { readOnlyHint: true },
    },
    (choice) => answer(() => core.library.find(choice)),
  );

  addTool(
    'get_file',
    {
      description:
        'Reads a file of the library: the text of a Markdown document, and for every file a link that downloads it for one hour without a login. Use the link to read a PDF.',
      inputSchema: z.object({ id: z.string() }),
      annotations: { readOnlyHint: true },
    },
    ({ id }) =>
      answer(async () => ({
        ...core.library.get(id),
        downloadUrl: link('GET', `/api/files/${id}/content`),
        ...(await core.library.text(id)),
      })),
  );

  addTool(
    'write_document',
    {
      description:
        'Adds a Markdown document to the library, for example assembly instructions for a project. With an id it replaces the text of that document instead. Read it with get_file first and pass the whole new text, because the old one is gone. get_file cuts a very long document: do not replace one that has cut.',
      inputSchema: z.object({
        id: z
          .string()
          .optional()
          .describe('Id of a document from list_files. Leave it out to add a new one'),
        name: z
          .string()
          .optional()
          .describe('File name that ends in .md, for a new document. rename_file changes it later'),
        text: z.string().min(1).describe('Markdown. HTML and pictures in it are not shown'),
        folderId: folderId.optional().describe('For a new document. move_files moves it later'),
      }),
    },
    ({ id, name, text, folderId }) =>
      answer(() => {
        if (id && (name !== undefined || folderId !== undefined)) {
          throw new RequestError('With an id pass only the text. Use rename_file and move_files');
        }
        if (id) return core.library.rewrite(id, text);
        if (!name || !isMarkdown(name)) throw new RequestError('The name has to end in .md');
        return core.library.add(name, new TextEncoder().encode(text), folderId);
      }),
  );

  addTool(
    'save_folder',
    {
      description:
        'Creates a project, or a folder in a project or another folder when you pass a parentId. With an id it renames or moves it with everything in it. Look with list_files first whether it is there already.',
      inputSchema: z.object({
        id: z
          .string()
          .optional()
          .describe('Id of an existing project or folder. Leave it out to create one'),
        name: z.string().optional(),
        parentId: z
          .string()
          .nullable()
          .optional()
          .describe('The project or folder that it goes into. null makes it a project'),
      }),
      annotations: { destructiveHint: false },
    },
    ({ id, name, parentId }) =>
      answer(() => {
        if (id) return core.library.changeFolder(id, { name, parentId });
        if (!name) throw new RequestError('A new project or folder needs a name');
        return core.library.addFolder(name, parentId);
      }),
  );

  addTool(
    'move_files',
    {
      description: 'Moves files into a project or folder, or out of all of them.',
      inputSchema: z.object({ ids: z.array(z.string()).min(1).max(500), folderId }),
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    ({ ids, folderId }) => answer(() => core.library.move(ids, folderId)),
  );

  addTool(
    'rename_file',
    {
      description:
        'Renames a file. It keeps its type. Jobs that were sliced before keep the old name.',
      inputSchema: z.object({ id: z.string(), name: z.string() }),
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    ({ id, name }) => answer(() => core.library.rename(id, name)),
  );

  addTool(
    'slice',
    {
      description:
        'Starts slicing an STL of the library and returns the job. Find it with list_files, or upload it with get_upload_command. With objects it turns and scales models, and puts several on one plate. With settings, speed and pauses this one job differs from its process profile.',
      inputSchema: sliceInput,
    },
    (request) => answer(async () => describeJob(await core.jobs.start(request), link)),
  );

  addTool(
    'list_jobs',
    {
      description:
        'Lists sliced jobs in short, the newest first, with when and with which spool they were printed. Use it to find an earlier job, for example to print it again: a finished job prints with start_print without slicing it again.',
      inputSchema: z.object({
        search: z.string().optional().describe('Part of the model name'),
        limit: z.number().int().min(1).max(100).default(20),
      }),
      annotations: { readOnlyHint: true },
    },
    (choice) => answer(() => listJobs(core, choice)),
  );

  addTool(
    'get_job',
    {
      description:
        "Reads a job: its status, then temperatures, print time, filament use and the G-code link, or Orca's error. Waits up to 20 seconds for a job that is not finished.",
      inputSchema: z.object({ id: z.string() }),
      annotations: { readOnlyHint: true },
    },
    ({ id }) => answer(async () => describeJob(await core.jobs.get(id, WAIT_MS), link)),
  );

  addTool(
    'list_printers',
    {
      description:
        'Lists the printers with their machine profile, build plate and current state, like progress and temperatures. space is where a printer can print. moveRange is where its head can go, and is missing when Seal cannot move it. heatLimits are the highest temperatures for set_temperature, and are missing when Seal cannot heat it. heating shows what Seal turned on, and when it turns it off again. cameras in the status has the names of the cameras that watch it. emergencyPause tells whether you may pause the running print without asking.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    () =>
      answer(async () => {
        const guards = core.guard.list();
        return (await core.printers.list()).map((printer) => {
          const guard = guards.find(({ printer: name }) => name === printer.name);
          const on = !!guard?.forAgents && allowed.emergency_pause;
          const heating = core.heating
            .list()
            .filter((heated) => heated.printer === printer.name)
            .map(({ heater, target, offAt }) => ({ heater, target, offAt }));
          return {
            ...printer,
            ...(heating.length && { heating }),
            emergencyPause: { on, ...guard?.paused },
          };
        });
      }),
  );

  addTool(
    'get_camera_photo',
    {
      description:
        'Shows what the cameras of a printer see now, to check on a print. Works for printers with "camera": true. Returns one picture of each camera, with its name before it, or only that of the camera you name. problem says why there is none from a camera. The picture can be grey and overexposed, so say when you are not sure about what you see.',
      inputSchema: z.object({
        printer: z.string().describe('Name from list_printers'),
        camera: z
          .string()
          .optional()
          .describe('Name of one of its cameras. Leave it out to see all of them'),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ printer, camera }) => {
      let shots: Shot[] = [];
      const described = await answer(async () => {
        shots = await core.printers.photos(printer, camera);
        const cameras = shots.map((shot) => ({
          name: shot.camera,
          ...('problem' in shot && { problem: shot.problem }),
        }));
        return { printer, takenAt: new Date().toISOString(), cameras };
      });
      if ('isError' in described) return described;
      const pictures = shots.flatMap((shot) =>
        'photo' in shot ? [{ type: 'text' as const, text: shot.camera }, jpeg(shot.photo)] : [],
      );
      return { content: [...described.content, ...pictures] };
    },
  );

  addTool(
    'get_checks',
    {
      description:
        'Reads what the print monitoring of Seal saw: it sends camera photos of running prints to a model and records the answers. The newest first. Each answer goes from 0 for no to 1 for yes, questions has their meaning, and from sure on it counts as a yes, which differs by problem. Each photo of a camera was asked about on its own, and the user chooses how many there are. For loose and tangle the highest answer counts, for strand and blob the one that two photos of the same camera reach, or a single one when there is only one. With several cameras the highest answer of them counts. cameras has the answers of each one, and how many of the photos are from it, in this order, or its problem when it gave no answer. It is null for old checks, which only had the camera in the printer. problem says why a check failed, reported whether the user got a notification, trouble what the user sees on the photos: yes for something to fix, harmless for something like a fine string that can stay, no for nothing. score counts, over all rated checks, the problems and how many of them were noticed, and the fine ones and how many of them were false alarms. Pass id to read one check with the photos that were sent. The model is often wrong, so look at the photos before you rely on it. Empty when the user did not turn the monitoring on.',
      inputSchema: z.object({
        printer: z.string().optional().describe('Name from list_printers'),
        file: z
          .string()
          .optional()
          .describe(
            'Only the checks of this print, with the file name from list_printers or a check',
          ),
        before: z.string().optional().describe('Id of a check, to read older ones than it'),
        id: z.string().optional().describe('Only this check, with its photos'),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ printer, file, before, id }) => {
      if (id === undefined) return answer(() => core.inspections.list({ printer, file, before }));
      const photos: Uint8Array[] = [];
      const described = await answer(async () => {
        const check = core.inspections.get(id);
        for (let i = 0; i < check.photos; i++) {
          photos.push(await Bun.file(await core.inspections.photoFile(id, `${i}`)).bytes());
        }
        return check;
      });
      if ('isError' in described) return described;
      return { content: [...described.content, ...photos.map(jpeg)] };
    },
  );

  addTool(
    'list_spools',
    {
      description: 'Lists the filament spools with their filament profile and remaining weight.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    () => answer(() => core.spools.list()),
  );

  const spoolDetails = z.object({
    name: z.string().min(1).describe('Vendor, material and color, as on the label'),
    filamentProfile: z.string().describe('Name of the filament profile to slice with'),
    remainingGrams: z.number().min(0).describe('Filament left, without the weight of the spool'),
    color: z.string().optional().describe('Hex color of the filament, such as #f3f0e8'),
    note: z.string().optional(),
  });
  addTool(
    'save_spool',
    {
      description:
        'Adds a spool, or corrects one when you pass its id. Details you leave out stay as they are.',
      inputSchema: spoolDetails.partial().extend({
        id: z.string().optional().describe('Id of an existing spool. Leave it out to add one'),
      }),
    },
    ({ id, ...details }) =>
      answer(() => {
        if (id) return core.spools.change(id, details);
        const spool = spoolDetails.safeParse(details);
        if (!spool.success) {
          throw new RequestError('A new spool needs name, filamentProfile and remainingGrams');
        }
        return core.spools.add(spool.data);
      }),
  );

  /** What an agent needs to know about something that it asked for. */
  const describe = ({ id, title, state, problem, expiresAt }: Asked, page = 'prints') => ({
    ...{ id, title, state, problem, expiresAt },
    ...(state === 'waiting' && { confirmAt: `${pages}/${page}/${id}` }),
  });

  addTool(
    'start_print',
    {
      description:
        'Asks the user to print a finished job. It checks the print and returns a link where the user confirms it. The user also gets a notification. Nothing prints before that, so give the user the link.',
      inputSchema: z.object({
        jobId: z.string(),
        printer: z.string().describe('Name from list_printers'),
        spoolId: z.string(),
      }),
      annotations: { destructiveHint: false },
    },
    (request) => answer(async () => describe(await core.printRequests.ask(request))),
  );

  addTool(
    'get_print_request',
    {
      description:
        'Reads what became of a print you asked for. Waits up to 20 seconds while the user has not answered. Do not call it again and again: tell the user to come back to you. After refused, expired or failed, do not ask again on your own.',
      inputSchema: z.object({ id: z.string().describe('From start_print') }),
      annotations: { readOnlyHint: true },
    },
    ({ id }) => answer(async () => describe(await core.printRequests.answerFor(id, WAIT_MS))),
  );

  addTool(
    'control_printer',
    {
      description:
        'Asks the user to pause, resume or stop the print that runs. It returns a link where the user confirms it, and they also get a notification. Nothing happens before that, so give the user the link. In an emergency tell them at once to use the Printers page or the switch of the printer, which is faster. A stopped print cannot go on.',
      inputSchema: z.object({
        printer: z.string().describe('Name from list_printers'),
        action: z.enum(CONTROLS),
      }),
      annotations: { destructiveHint: false },
    },
    ({ printer, action }) =>
      answer(async () => describe(await core.controlRequests.ask(printer, action), 'controls')),
  );

  const axis = z.number().optional();
  addTool(
    'move_position',
    {
      description:
        'Asks the user to move the head, on one axis or several. An axis that you leave out stays where it is. It returns a link where the user confirms it, and nothing moves before that. Works only while nothing prints and nothing is paused. It may home the printer first, so the plate has to be empty. Pass z too when the printer is not homed.',
      inputSchema: z.object({
        printer: z.string().describe('Name from list_printers'),
        x: axis,
        y: axis,
        z: axis.describe(
          'Millimeters above the plate. All three have to be in the moveRange of the printer',
        ),
      }),
      annotations: { destructiveHint: false },
    },
    ({ printer, ...position }) =>
      answer(async () =>
        describe(await core.controlRequests.askToMove(printer, position), 'controls'),
      ),
  );

  const degrees = z.number().int().min(0).optional();
  addTool(
    'set_temperature',
    {
      description:
        'Asks the user to heat the nozzle, the bed or both, for example to change the filament. It returns a link where the user confirms it, and nothing heats before that. 0 turns a heater off at once, without asking: do that as soon as the heat is not needed any more. A heater that you leave out stays as it is. Works only while nothing prints and nothing is paused. Seal turns off what it heated after 15 minutes. list_printers shows when it is hot.',
      inputSchema: z.object({
        printer: z.string().describe('Name from list_printers'),
        nozzle: degrees.describe('In °C, up to the heatLimits of the printer'),
        bed: degrees,
      }),
      annotations: { destructiveHint: false },
    },
    ({ printer, ...heat }) =>
      answer(async () => {
        const { turnedOff, asked } = await core.controlRequests.askToHeat(printer, heat);
        return {
          ...(turnedOff.length && { turnedOff }),
          ...(asked && describe(asked, 'controls')),
        };
      }),
  );

  addTool(
    'emergency_pause',
    {
      description:
        'Pauses a print at once, without asking, when it goes wrong: a part came off the plate, loose strands of filament, or a lump at the nozzle. Works only while the user turned the emergency pause on for exactly this print, see emergencyPause in list_printers. Look at two photos some seconds apart first. The user gets a notification with your reason. When they do not answer within 10 minutes, Seal stops the print. You cannot undo it: only the user resumes.',
      inputSchema: z.object({
        printer: z.string().describe('Name from list_printers'),
        reason: z.string().min(1).max(200).describe('What you see, in one short sentence'),
      }),
      annotations: { destructiveHint: true },
    },
    ({ printer, reason }) => answer(() => core.guard.pause(printer, reason)),
  );

  addTool(
    'get_control_request',
    {
      description:
        'Reads what became of a request from control_printer, move_position or set_temperature. Waits up to 20 seconds while the user has not answered. started means that the printer does it: list_printers shows how far it is. After refused, expired or failed, do not ask again on your own.',
      inputSchema: z.object({ id: z.string().describe('From the tool that asked') }),
      annotations: { readOnlyHint: true },
    },
    ({ id }) =>
      answer(async () => describe(await core.controlRequests.answerFor(id, WAIT_MS), 'controls')),
  );

  addTool(
    'start_calibration',
    {
      description:
        'Slices a test print for a filament profile and returns its job id. Print it with start_print. The order is temperature, pressure_advance, flow, and each one needs the result of the one before in the profile.',
      inputSchema: z.object({
        filament: z.string().describe('Name of a user filament profile'),
        test: z.enum(CALIBRATION_TESTS),
        printer: z.string().describe('Name from list_printers'),
        process: z.string().describe('Name of a process profile, usually the 0.20 mm standard one'),
      }),
    },
    (request) => answer(() => core.calibrations.start(request)),
  );

  addTool(
    'list_calibrations',
    {
      description:
        'Lists calibrations, the newest first. One with photos but without suggestion and result waits for you to look at it.',
      inputSchema: z.object({ filament: z.string().optional() }),
      annotations: { readOnlyHint: true },
    },
    ({ filament }) => answer(() => core.calibrations.list(filament)),
  );

  addTool(
    'get_calibration',
    {
      description:
        'Reads one calibration and shows the photos of it. Read the guide read-calibration-photos before you judge them.',
      inputSchema: z.object({ id: z.string() }),
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => {
      const described = await answer(() => core.calibrations.get(id));
      if ('isError' in described) return described;
      const { photos } = await core.calibrations.get(id);
      const images = await Promise.all(
        photos.map(async (name) =>
          jpeg(await Bun.file(await core.calibrations.photoFile(id, name)).bytes()),
        ),
      );
      return { content: [...described.content, ...images] };
    },
  );

  addTool(
    'suggest_calibration',
    {
      description:
        'Records the value you read from the photos and why. It does not change the profile, accept_calibration does. If the photos do not show enough, do not guess: ask the user for a better one.',
      inputSchema: z.object({
        id: z.string(),
        value: z
          .number()
          .describe('The new setting itself, not the block, height or difference it comes from'),
        reason: z.string().describe('What you saw, in one or two sentences'),
      }),
    },
    ({ id, value, reason }) => answer(() => core.calibrations.suggest(id, value, reason)),
  );

  addTool(
    'accept_calibration',
    {
      description:
        'Saves the suggested value to the filament profile. Tell the user the value and why. When the photos leave real doubt, ask the user before you save.',
      inputSchema: z.object({ id: z.string() }),
    },
    ({ id }) => answer(() => core.calibrations.acceptSuggestion(id)),
  );

  /** Adds a tool that deletes one thing. The core checks again whether the owner allows it. */
  const addDeleting = <Input extends z.ZodObject>(
    name: AgentTool,
    description: string,
    inputSchema: Input,
    remove: (input: z.infer<Input>) => Promise<unknown>,
  ) =>
    addTool(
      name,
      { description, inputSchema, annotations: { destructiveHint: true, idempotentHint: false } },
      ((input: z.infer<Input>) =>
        answer(async () => {
          await remove(input);
          return { deleted: true };
        })) as never,
    );
  const byId = z.object({ id: z.string() });

  addDeleting(
    'delete_job',
    'Deletes a sliced job for good, with its G-code, the checks of its prints and its calibration, if it is one. A value that was saved to the profile stays, and so does its model on the Files page.',
    byId,
    ({ id }) => core.cleanup.removeJob(id),
  );
  addDeleting(
    'delete_file',
    'Deletes a model or a document of the library for good. Jobs that were sliced from a model stay and still print.',
    byId,
    ({ id }) => core.cleanup.removeFile(id),
  );
  addDeleting(
    'delete_folder',
    'Deletes a project or folder for good, with all folders, models and documents in it. Look with list_files what is in it and tell the user before. To keep files, move them out first.',
    byId,
    ({ id }) => core.cleanup.removeFolder(id),
  );
  addDeleting(
    'delete_spool',
    'Deletes a spool for good. When it is only empty and the user has a new one of the same filament, correct its weight with save_spool instead.',
    byId,
    ({ id }) => core.cleanup.removeSpool(id),
  );
  addDeleting(
    'delete_profile',
    'Deletes a user profile. System profiles stay, and so does a profile that a spool, a printer, a calibration or another profile needs.',
    z.object({ kind, name: z.string() }),
    ({ kind, name }) => core.cleanup.removeProfile(kind, name),
  );
  addDeleting(
    'delete_calibration_photo',
    'Deletes a photo of a calibration for good, for example a blurry one. A suggestion that was made with it goes too.',
    z.object({ id: z.string(), photo: z.string().describe('Name from photos in get_calibration') }),
    ({ id, photo }) => core.cleanup.removeCalibrationPhoto(id, photo),
  );

  return server;
}

function jpeg(photo: Uint8Array) {
  return { type: 'image' as const, data: photo.toBase64(), mimeType: 'image/jpeg' };
}

function describeJob(job: Job, link: MakeLink) {
  return job.status === 'done' ? { ...job, gcodeUrl: link('GET', `/jobs/${job.id}/gcode`) } : job;
}

async function answer(call: () => unknown) {
  try {
    const text = JSON.stringify(await call(), null, 2);
    return { content: [{ type: 'text' as const, text }] };
  } catch (error) {
    const expected = [RequestError, ForbiddenError, OrcaError, PrinterError].some(
      (type) => error instanceof type,
    );
    if (!expected) console.error(error);
    const text = expected ? (error as Error).message : 'The server failed. See its log';
    return { content: [{ type: 'text' as const, text }], isError: true };
  }
}
