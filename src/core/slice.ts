import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join, resolve } from 'node:path';
import { type PlacedPart, readWithOrca, type SettingValue, sliceWithOrca } from '../orca/cli.ts';
import { OrcaDataDir } from '../orca/data-dir.ts';
import { numberSetting, readSettings } from '../orca/gcode.ts';
import { bedTemperatureKey, type Plate } from '../orca/plates.ts';
import { RequestError } from './request-error.ts';
import { Mesh } from './stl.ts';

export type SliceRequest = {
  modelFile: string;
  /** Profile names, either a user profile or one that ships with Orca. */
  printer: string;
  process: string;
  filament: string;
  /** The build plate on the printer. It decides the bed temperature, so there is no default. */
  plate: Plate;
  setup?: SliceSetup;
};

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
};

export type SliceLocations = { orcaHome: string; profilesDir: string; outputDir: string };

export async function slice(
  request: SliceRequest,
  locations: SliceLocations,
): Promise<SliceResult> {
  const { plate, setup = {} } = request;
  const modelFile = resolve(request.modelFile);

  await using dataDir = await OrcaDataDir.create(locations.orcaHome, locations.profilesDir);
  const workDir = await mkdtemp(join(tmpdir(), 'slice-'));
  try {
    const output = await sliceWithOrca({
      orcaHome: locations.orcaHome,
      dataDir: dataDir.path,
      model: setup.parts ? await splitParts(modelFile, setup.parts, workDir) : modelFile,
      machineFile: await machineFile(request.printer, setup, dataDir, locations.orcaHome),
      processFile: await dataDir.profileFile('process', request.process, setup.process),
      filamentFile: await dataDir.profileFile('filament', request.filament, setup.filament),
      plate,
      outputDir: workDir,
    });

    const settings = readSettings(await Bun.file(output.gcodeFile).text());
    const bedKey = bedTemperatureKey(plate);
    const bedTemperature = {
      firstLayer: numberSetting(settings, `${bedKey}_initial_layer`),
      otherLayers: numberSetting(settings, bedKey),
    };
    // Orca marks a plate as unsuitable with 0 degrees. Its CLI slices anyway and leaves the bed cold.
    if (bedTemperature.firstLayer === 0 || bedTemperature.otherLayers === 0) {
      throw new RequestError(`Filament "${request.filament}" does not support the ${plate}`);
    }

    await mkdir(locations.outputDir, { recursive: true });
    const gcodeFile = join(locations.outputDir, `${basename(modelFile, extname(modelFile))}.gcode`);
    await copyFile(output.gcodeFile, gcodeFile);

    return {
      ...output,
      gcodeFile,
      modelSha256: new Bun.CryptoHasher('sha256')
        .update(await Bun.file(modelFile).bytes())
        .digest('hex'),
      layerHeight: numberSetting(settings, 'layer_height'),
      nozzleTemperature: {
        firstLayer: numberSetting(settings, 'nozzle_temperature_initial_layer'),
        otherLayers: numberSetting(settings, 'nozzle_temperature'),
      },
      bedTemperature,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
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
