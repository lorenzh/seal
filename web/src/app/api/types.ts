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
  errorCode: number;
  file: string;
  progressPercent: number;
  layer: number;
  totalLayers: number;
  secondsLeft: number;
  nozzle: { temperature: number; target: number };
  bed: { temperature: number; target: number };
};

export type PrintControl = 'pause' | 'resume' | 'stop';

export type Printer = { name: string; profile: string; plate: Plate } & (
  | { online: true; status: PrinterStatus }
  | { online: false; problem: string }
);

/** What the owner edits. Only they see the address. */
export type PrinterDetails = { name: string; host: string; profile: string; plate: Plate };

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

/** A project, or a group when it is inside another folder. */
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
export type ProfileSummary = { name: string; source: 'user' | 'system'; inherits?: string };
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
  action: PrintControl | 'move';
  file?: string;
  position?: { x: number; y: number; z: number };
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
