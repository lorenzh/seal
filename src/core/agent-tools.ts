/**
 * What agents can do here, by topic, with the words that the owner reads in the settings. The names are the
 * ones of the tools in `src/mcp/server.ts`, and a test compares both.
 */
export const AGENT_TOOLS = [
  {
    topic: 'Prints and printers',
    tools: {
      list_printers: 'See your printers and what they do',
      get_camera_photo: 'See a photo of the camera',
      get_checks: 'Read the checks of the print monitoring, with photos',
      start_print: 'Ask you to start a print',
      get_print_request: 'Read your answer to that',
      control_printer: 'Ask you to pause, resume, stop or move',
      get_control_request: 'Read your answer to that',
      emergency_pause: 'Pause a print at once, when you allowed it for that print',
    },
  },
  {
    topic: 'Slicing',
    tools: {
      slice: 'Slice a model',
      list_jobs: 'Find earlier jobs',
      get_job: 'Read a job, with its G-code',
    },
  },
  {
    topic: 'Files',
    tools: {
      list_files: 'See your projects, folders and files',
      get_file: 'Read and download a file',
      get_upload_command: 'Upload models, documents and calibration photos',
      write_document: 'Write a document',
      save_folder: 'Create, rename and move projects and folders',
      move_files: 'Move files',
      rename_file: 'Rename files',
    },
  },
  {
    topic: 'Profiles and spools',
    tools: {
      list_profiles: 'Find profiles',
      get_profile: 'Read a profile',
      save_profile: 'Create and change profiles',
      list_spools: 'See your spools',
      save_spool: 'Add and correct spools',
    },
  },
  {
    topic: 'Calibration',
    tools: {
      start_calibration: 'Slice a test print',
      list_calibrations: 'See your calibrations',
      get_calibration: 'Read a calibration, with photos',
      suggest_calibration: 'Suggest a value',
      accept_calibration: 'Save the suggested value to the profile',
    },
  },
  { topic: 'Help for agents', tools: { read_guide: 'Read how a task is done here' } },
] as const;

type NamesOf<Topic> = Topic extends { tools: infer Tools } ? keyof Tools : never;
export type AgentTool = NamesOf<(typeof AGENT_TOOLS)[number]>;
export const AGENT_TOOL_NAMES = AGENT_TOOLS.flatMap(({ tools }) =>
  Object.keys(tools),
) as AgentTool[];
