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
      control_printer: 'Ask you to pause, resume or stop a print',
      move_position: 'Ask you to move the head, on one axis or several',
      set_temperature: 'Ask you to heat the nozzle or the bed, and turn them off without asking',
      get_control_request: 'Read your answer to these',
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
      write_document: 'Write a document, or replace the text of one',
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
  {
    topic: 'Deleting',
    tools: {
      delete_job: 'Delete a job, with its G-code, its calibration and its checks',
      delete_file: 'Delete a model or a document',
      delete_folder: 'Delete a project or folder, with everything in it',
      delete_spool: 'Delete a spool',
      delete_profile: 'Delete a profile of your own',
      delete_calibration_photo: 'Delete a photo of a calibration',
    },
  },
  { topic: 'Help for agents', tools: { read_guide: 'Read how a task is done here' } },
] as const;

type NamesOf<Topic> = Topic extends { tools: infer Tools } ? keyof Tools : never;
export type AgentTool = NamesOf<(typeof AGENT_TOOLS)[number]>;
export const AGENT_TOOL_NAMES = AGENT_TOOLS.flatMap(({ tools }) =>
  Object.keys(tools),
) as AgentTool[];

/** What it deletes is gone, so the owner has to turn these on. All others are on until they turn them off. */
export function isDeleting(tool: AgentTool): boolean {
  return tool.startsWith('delete_');
}
