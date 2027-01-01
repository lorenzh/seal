/** What the server's `/api` answers. The server's own types are in `src/core/`. */

export const PLATES = [
  'Textured PEI Plate',
  'High Temp Plate',
  'Cool Plate',
  'Engineering Plate',
] as const;
export type Plate = (typeof PLATES)[number];

export type PrinterStatus = {
  state: 'idle' | 'printing' | 'finished' | 'failed' | 'stopped' | 'paused' | 'busy' | 'unknown';
  ready: boolean;
  camera: boolean;
  /** The names of all that watch the printer. */
  cameras: string[];
  /** By the name of a camera: the only part of its picture that the live view shows. */
  liveAreas?: Record<string, Area>;
  errorCode: number;
  /** What is wrong, for printers that say it in words. */
  problem?: string;
  file: string;
  progressPercent: number;
  /** Both are 0 when the printer does not tell them. */
  layer: number;
  totalLayers: number;
  secondsLeft: number;
  nozzle: { temperature: number; target: number };
  bed: { temperature: number; target: number };
};

export type PrintControl = 'pause' | 'resume' | 'stop';

/** Where a printer can print, in millimeters. A round plate has its middle at 0. */
export type BuildSpace = { x: [number, number]; y: [number, number]; height: number };

export type Printer = { name: string; profile: string; plate: Plate; space?: BuildSpace } & (
  | { online: true; status: PrinterStatus }
  | { online: false; problem: string }
);

/** What the owner edits. Only they see the address. The server never tells the secret. */
export type PrinterDetails = {
  name: string;
  host: string;
  profile: string;
  plate: Plate;
  connection: string;
  serial: string | null;
  hasSecret: boolean;
  /** Ids of cameras, and `printer` for the one that is built in. */
  cameras: string[];
};
/** What the owner enters. An empty secret is as before. */
export type PrinterInput = Omit<PrinterDetails, 'serial' | 'hasSecret' | 'cameras'> & {
  secret: string;
  serial: string;
};
/** A part of a picture, in percent of its width and height, from the top left corner. */
export type Area = { x: number; y: number; width: number; height: number };
/** A camera that is a part of a printer. `used` tells whether it is ticked there. */
export type BuiltInCamera = { printer: string; area: Area; areaLive: boolean; used: boolean };
/** A camera next to the printers. Of its address the server only tells the host. */
export type Camera = {
  id: string;
  name: string;
  /** Empty when a backup came back, because that has no addresses. */
  place: string;
  /** Which part of its pictures the monitoring sends. */
  area: Area;
  /** Whether the live view shows only that part too. */
  areaLive: boolean;
  /** The names of the printers that it watches. */
  printers: string[];
};
export type CameraInput = { name: string; url: string; area?: Area; areaLive?: boolean };
export type PrinterAccess = Pick<PrinterInput, 'connection' | 'host'> & {
  secret?: string;
  serial?: string;
  /** The printer that is edited, whose secret the server knows. */
  name?: string;
};

/** A way to talk to printers. */
export type Connection = {
  id: string;
  name: string;
  printers: string;
  testedWith: string[];
  secret?: { name: string; required: boolean; help: string };
  serial?: { help: string };
  port?: number;
  machines: string;
};

export type JobResult = {
  orcaVersion: string;
  printSeconds: number;
  filamentMillimeters: number;
  filamentGrams: number;
  layerHeight: number;
  nozzleTemperature: { firstLayer: number; otherLayers: number };
  bedTemperature: { firstLayer: number; otherLayers: number };
  /** Heights where the G-code really pauses. */
  pauses?: number[];
};

/** Degrees around fixed axes, first x, then y, then z. */
export type Rotation = { x: number; y: number; z: number };

/** One model on the plate, turned and scaled, once or several times. */
export type PlateObject = {
  modelId: string;
  name: string;
  copies: number;
  rotation: Rotation;
  scale: number;
};

/** What one job does differently from its profiles. */
export type JobSettings = {
  /** Orca's process settings. They win over `speed`. */
  settings?: Record<string, SettingValue>;
  /** Percent of the speeds in the process profile. */
  speed?: number;
  /** Heights in millimeters. */
  pauses?: number[];
};

type SliceSettings = JobSettings & {
  printer: string;
  process: string;
  filament: string;
  plate: Plate;
};

/** One model as it is, or what to put on the plate. */
export type SliceChoice = SliceSettings &
  ({ modelId: string } | { objects: Omit<PlateObject, 'name'>[] });

/** A project, or a folder inside of one. */
export type Folder = {
  id: string;
  name: string;
  parentId: string | null;
  /** With the folders around it, like "Lamp / Feet". */
  path: string;
};

export type LibraryFile = {
  id: string;
  name: string;
  kind: 'model' | 'document';
  /** Null when it is in no project. */
  folderId: string | null;
  bytes: number;
  addedAt: string;
};

export type Library = { folders: Folder[]; files: LibraryFile[] };

export type Job = {
  id: string;
  /** Only calibration prints have one. */
  setup?: object;
  createdAt: string;
  modelName: string;
  /** `objects` is there when it is more than one model as it is. `modelId` is the first one then. */
  request: SliceSettings & { modelId: string; objects?: PlateObject[] };
  profileCommit: string;
} & (
  | { status: 'queued' | 'running' }
  | { status: 'done'; finishedAt: string; result: JobResult }
  | { status: 'failed'; finishedAt: string; error: string }
);

export type SpoolDetails = {
  name: string;
  filamentProfile: string;
  remainingGrams: number;
  color?: string;
  note?: string;
};

export type Spool = SpoolDetails & {
  id: string;
  prints: { jobId: string; grams: number; startedAt: string }[];
};

export type ProfileKind = 'filament' | 'process' | 'machine';
export type SettingValue = string | string[];
export type ProfileSummary = {
  name: string;
  source: 'user' | 'system';
  inherits?: string;
  /** Why it cannot be used. */
  problem?: string;
};
export type ProfileList = { total: number; profiles: ProfileSummary[] };

export type Profile = ProfileSummary & {
  kind: ProfileKind;
  revision: string | null;
  ownSettings: Record<string, SettingValue>;
  settings: Record<string, SettingValue>;
};

export type ProfileChange = {
  inherits?: string;
  settings: Record<string, SettingValue | null>;
  revision: string | null;
  reason: string;
};

export type Commit = { revision: string; date: string; reason: string };

export type PrintRequest = { jobId: string; printer: string; spoolId: string };
/** A print that an agent asks for. */
export type AskedPrint = PrintRequest & Asked;
/** Something else that an agent asks for. `file` is what prints, `position` where the head goes. */
export type AskedControl = Asked & {
  printer: string;
  action: PrintControl | 'move' | 'heat';
  file?: string;
  /** Only the axes that move. */
  position?: { x?: number; y?: number; z?: number };
  /** The new temperatures. A heater that is not here stays as it is. */
  heat?: Partial<Record<Heater, number>>;
};
type Asked = {
  id: string;
  agent: string;
  title: string;
  askedAt: string;
  expiresAt: string;
  state: 'waiting' | 'starting' | 'started' | 'refused' | 'expired' | 'failed';
  problem?: string;
};
/** All of them, and how the owner can prove here that they are present. */
export type AskedPrints = { requests: AskedPrint[]; prove: ('passkey' | 'code' | 'password')[] };
export type AskedControls = { requests: AskedControl[] };
export type PrintPlan = { started: false; question: string; confirmationCode: string };

export const CALIBRATION_TESTS = ['temperature', 'pressure_advance', 'flow'] as const;
export type CalibrationTest = (typeof CALIBRATION_TESTS)[number];

export type Scale =
  | { kind: 'samples'; samples: { label: string; value: number }[] }
  | { kind: 'height'; start: number; perMillimeter: number; millimeters: number };

export type CalibrationRequest = {
  filament: string;
  test: CalibrationTest;
  printer: string;
  process: string;
};

export type Calibration = CalibrationRequest & {
  id: string;
  createdAt: string;
  jobId: string;
  before: number;
  scale: Scale;
  howToRead: string;
  photos: string[];
  suggestion?: { value: number; reason: string; at: string };
  result?: { value: number; revision: string | null; at: string };
};

export type Heater = 'nozzle' | 'bed';
/** A heater that Seal turned on, and turns off again at `offAt`. */
export type Heated = { printer: string; heater: Heater; target: number; offAt: string };

/** A print that agents may pause without asking. */
export type Guard = {
  printer: string;
  file: string;
  /** False when only the monitoring paused it. */
  forAgents: boolean;
  /** Set once someone used it. Seal stops the print at `stopsAt` when nobody answers. */
  paused?: { at: string; by: string; reason: string; stopsAt: string };
};

export type ProblemKind = 'loose' | 'tangle' | 'strand' | 'blob';
export type Monitoring = {
  on: boolean;
  /** Whether it may pause a print when two checks agree. */
  pause: boolean;
  /** Which problems pause it. */
  pauseFor: ProblemKind[];
  hasKey: boolean;
  /** Of each camera, for each check. */
  photos: number;
  firstLayers: number;
  firstMinutes: number;
  laterMinutes: number;
};
/** Which notifications the devices of the owner get. */
export type NoticeChoice = Record<
  'requests' | 'finished' | 'help' | 'emergency' | 'checks',
  boolean
>;
/** After so many days without use a job is deleted. 0 keeps all of them. */
export type Cleanup = { afterDays: number };
/** Tools of the MCP server that belong together, and whether agents have them. */
export type ToolTopic = { topic: string; tools: { name: string; about: string; on: boolean }[] };
export type Settings = {
  developer: boolean;
  monitoring: Monitoring;
  notifications: NoticeChoice;
  cleanup: Cleanup;
  tools: ToolTopic[];
};
export type SettingsChange = {
  developer?: boolean;
  monitoring?: Partial<Omit<Monitoring, 'hasKey'>> & { key?: string };
  notifications?: Partial<NoticeChoice>;
  cleanup?: Cleanup;
  tools?: Record<string, boolean>;
};

/** What the model answered about a print, from 0 for no to 1 for yes. */
export type CheckAnswers = Record<'loose' | 'tangle' | 'strand' | 'blob' | 'visible', number>;
/** What one camera had to do with a check. */
export type CheckedCamera = {
  name: string;
  /** Whether it stands next to the printer. */
  own: boolean;
  /** How many of the photos are from it. */
  photos: number;
  answers: Partial<CheckAnswers> | null;
  problem: string | null;
};
/** One look at a print. */
export type Check = {
  id: string;
  at: string;
  printer: string;
  file: string;
  layer: number;
  /** How many there are. */
  photos: number;
  model: string | null;
  /** Older checks were not asked everything. */
  answers: Partial<CheckAnswers> | null;
  tokens: number | null;
  milliseconds: number | null;
  /** Only in developer mode. */
  raw: unknown;
  problem: string | null;
  /** Whose photos these are, in this order. Null for old checks, which only had the camera in the printer. */
  cameras: CheckedCamera[] | null;
  /** Whether the owner got a notification. */
  reported: boolean;
  /** What the owner sees on the photos. `yes` needs fixing, `harmless` can stay. */
  trouble: 'yes' | 'harmless' | 'no' | 'unclear' | null;
};
/** All checks of one job, in short. `file` is empty for checks without a print. */
export type CheckedPrint = {
  file: string;
  printer: string;
  checks: number;
  firstAt: string;
  lastAt: string;
  /** How many of them saw a problem. */
  found: number;
  /** How many of them got no answer. */
  failed: number;
};
/** What came back when the owner asked again about the photos of a check. */
export type NewAnswers = Pick<Check, 'model' | 'answers' | 'tokens' | 'raw'>;
/** From here on an answer about a problem counts as a yes. */
export type Sure = Record<Exclude<keyof CheckAnswers, 'visible'>, number>;
export type Checks = {
  questions: Record<keyof CheckAnswers, string>;
  sure: Sure;
  /** Over all checks that the owner rated. */
  score: { problems: number; noticed: number; fine: number; falseAlarms: number };
  entries: Check[];
  more: boolean;
};

export type Diagnostics = {
  startedAt: string;
  versions: { orca: string; bun: string; sqlite: string };
  memoryBytes: number;
  storage: { name: string; bytes: number }[];
};
