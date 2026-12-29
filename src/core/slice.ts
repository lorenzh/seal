import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join, resolve } from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { type PlacedPart, readWithOrca, type SettingValue, sliceWithOrca } from '../orca/cli.ts';
import { OrcaDataDir } from '../orca/data-dir.ts';
import { bambuPackage, numberSetting, readSettings, textSetting } from '../orca/gcode.ts';
import { bedTemperatureKey, type Plate } from '../orca/plates.ts';
import { atSpeed, type JobSettings } from './job-settings.ts';
import { addPauses } from './pauses.ts';
import { isTurnedOrScaled, type PlateObject, turnAndScale } from './plate-objects.ts';
import { RequestError } from './request-error.ts';
import { Mesh } from './stl.ts';

const PACKAGE = 'package.gcode.3mf';

export type SliceRequest = JobSettings & {
  /** One model as it is. The G-code is named after it. */
  modelFile: string;
  /** What to put on the plate instead, when it is more than that. */
  objects?: SliceObject[];
  /** Another file name for the G-code. */
  name?: string;
  /** Profile names, either a user profile or one that ships with Orca. */
  printer: string;
  process: string;
  filament: string;
  /** The build plate on the printer. It decides the bed temperature, so there is no default. */
  plate: Plate;
  /** Bambu Lab printers take the G-code only in a package, which goes next to it. */
  forBambu?: boolean;
  setup?: SliceSetup;
};

export type SliceObject = Pick<PlateObject, 'copies' | 'rotation' | 'scale'> & { file: string };

/** What a calibration print changes compared to its profiles. The profiles themselves stay as they are. */
export type SliceSetup = {
  process?: Record<string, SettingValue>;
  filament?: Record<string, SettingValue>;
  /** G-code for every new layer. It can use Orca's placeholders, like `{layer_z}`. */
  layerChangeGcode?: string;
  /** Splits the model file into parts with their own settings, in the order of its triangles. */
  parts?: { triangles: number; settings: Record<string, string> }[];
};

export type SliceResult = {
  gcodeFile: string;
  orcaVersion: string;
  modelSha256: string;
  layerHeight: number;
  nozzleTemperature: { firstLayer: number; otherLayers: number };
  bedTemperature: { firstLayer: number; otherLayers: number };
  printSeconds: number;
  filamentMillimeters: number;
  filamentGrams: number;
  /** Where the print really pauses. */
  pauses?: number[];
};

export type SliceLocations = {
  orcaHome: string;
  profilesDir: string;
  outputDir: string;
  /** Whose profiles the request needs. All of them without it, which is slower. */
  vendors?: string[];
};

export async function slice(
  request: SliceRequest,
  locations: SliceLocations,
): Promise<SliceResult> {
  const { plate, setup = {} } = request;
  const modelFile = resolve(request.modelFile);
  const name = request.name ?? basename(modelFile);

  const { orcaHome, profilesDir, vendors } = locations;
  await using dataDir = await OrcaDataDir.create(orcaHome, profilesDir, vendors);
  const workDir = await mkdtemp(join(tmpdir(), 'slice-'));
  try {
    const output = await sliceWithOrca({
      orcaHome: locations.orcaHome,
      dataDir: dataDir.path,
      model: setup.parts
        ? await splitParts(modelFile, setup.parts, workDir)
        : request.objects
          ? await placeObjects(request.objects, workDir)
          : [modelFile],
      machineFile: await machineFile(request.printer, setup, dataDir, locations.orcaHome),
      processFile: await processFile(request, dataDir, locations.orcaHome),
      filamentFile: await dataDir.profileFile('filament', request.filament, setup.filament),
      plate,
      outputDir: workDir,
      packageName: request.forBambu ? PACKAGE : undefined,
    });

    const gcode = await Bun.file(output.gcodeFile).text();
    const settings = readSettings(gcode);
    const bedKey = bedTemperatureKey(plate);
    const bedTemperature = {
      firstLayer: numberSetting(settings, `${bedKey}_initial_layer`),
      otherLayers: numberSetting(settings, bedKey),
    };
    // Orca marks a plate as unsuitable with 0 degrees. Its CLI slices anyway and leaves the bed cold.
    if (bedTemperature.firstLayer === 0 || bedTemperature.otherLayers === 0) {
      throw new RequestError(`Filament "${request.filament}" does not support the ${plate}`);
    }

    const paused =
      request.pauses &&
      addPauses(gcode, request.pauses, textSetting(settings, 'machine_pause_gcode'));

    await mkdir(locations.outputDir, { recursive: true });
    const gcodeFile = join(locations.outputDir, `${basename(name, extname(name))}.gcode`);
    await Bun.write(gcodeFile, paused?.gcode ?? Bun.file(output.gcodeFile));
    if (request.forBambu) {
      const made = await Bun.file(join(workDir, PACKAGE)).bytes();
      await Bun.write(bambuPackage(gcodeFile), paused ? replaceGcode(made, paused.gcode) : made);
    }

    return {
      ...output,
      gcodeFile,
      modelSha256: await sha256(request.objects?.map(({ file }) => file) ?? [modelFile]),
      layerHeight: numberSetting(settings, 'layer_height'),
      nozzleTemperature: {
        firstLayer: numberSetting(settings, 'nozzle_temperature_initial_layer'),
        otherLayers: numberSetting(settings, 'nozzle_temperature'),
      },
      bedTemperature,
      ...(paused && { pauses: paused.pauses }),
    };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

/** Orca makes the package before slicer adds the pauses. The printer compares the checksum in it. */
export function replaceGcode(bambu: Uint8Array, gcode: string): Uint8Array {
  const files = unzipSync(bambu);
  const plate = 'Metadata/plate_1.gcode';
  if (!files[plate]) throw new Error('The package for Bambu Lab printers has no G-code');
  const bytes = new TextEncoder().encode(gcode);
  files[plate] = bytes;
  const checksum = new Bun.CryptoHasher('md5').update(bytes).digest('hex').toUpperCase();
  files[`${plate}.md5`] = new TextEncoder().encode(checksum);
  return zipSync(files);
}

async function sha256(files: string[]): Promise<string> {
  const hasher = new Bun.CryptoHasher('sha256');
  for (const file of files) hasher.update(await Bun.file(file).bytes());
  return hasher.digest('hex');
}

/** Writes every turned or scaled model once, and names its file once for every copy. */
async function placeObjects(objects: SliceObject[], dir: string): Promise<string[]> {
  const files: string[] = [];
  for (const [i, object] of objects.entries()) {
    let file = resolve(object.file);
    if (isTurnedOrScaled(object)) {
      const stl = turnAndScale(await Bun.file(file).bytes(), object);
      file = join(dir, `${i + 1}-${basename(file)}`);
      await Bun.write(file, stl);
    }
    for (let copy = 0; copy < object.copies; copy++) files.push(file);
  }
  return files;
}

/** The process profile with what this job changes. A setting of its own wins over the speed. */
async function processFile(
  { process: name, setup, settings, speed }: SliceRequest,
  dataDir: OrcaDataDir,
  orcaHome: string,
): Promise<string> {
  const file = await dataDir.profileFile('process', name, setup?.process);
  if (!settings && speed === undefined) return file;
  const speeds =
    speed === undefined
      ? {}
      : atSpeed(await readWithOrca(orcaHome, dataDir.path, 'process', file), speed);
  return dataDir.profileFile('process', name, { ...speeds, ...setup?.process, ...settings });
}

async function machineFile(
  name: string,
  { layerChangeGcode }: SliceSetup,
  dataDir: OrcaDataDir,
  orcaHome: string,
): Promise<string> {
  const file = await dataDir.profileFile('machine', name);
  if (!layerChangeGcode) return file;
  const settings = await readWithOrca(orcaHome, dataDir.path, 'machine', file);
  return dataDir.profileFile('machine', name, {
    layer_change_gcode: `${settings.layer_change_gcode ?? ''}\n${layerChangeGcode}`.trim(),
  });
}

async function splitParts(
  modelFile: string,
  parts: NonNullable<SliceSetup['parts']>,
  dir: string,
): Promise<PlacedPart[]> {
  const { triangles } = Mesh.read(await Bun.file(modelFile).bytes());
  const starts = parts.map((_, i) =>
    parts.slice(0, i).reduce((sum, part) => sum + part.triangles, 0),
  );
  return Promise.all(
    parts.map(async (part, i) => {
      const start = starts[i] ?? 0;
      const mesh = new Mesh(triangles.slice(start, start + part.triangles));
      const file = join(dir, `part-${i + 1}.stl`);
      await Bun.write(file, mesh.write());
      return { file, settings: part.settings };
    }),
  );
}
