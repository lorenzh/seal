import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join, resolve } from 'node:path';
import { sliceWithOrca } from '../orca/cli.ts';
import { OrcaDataDir } from '../orca/data-dir.ts';
import { numberSetting, readSettings } from '../orca/gcode.ts';
import { bedTemperatureKey, type Plate } from '../orca/plates.ts';
import { RequestError } from './request-error.ts';

export type SliceRequest = {
  modelFile: string;
  /** Profile names, either a user profile or one that ships with Orca. */
  printer: string;
  process: string;
  filament: string;
  /** The build plate on the printer. It decides the bed temperature, so there is no default. */
  plate: Plate;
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
  const { plate } = request;
  const modelFile = resolve(request.modelFile);

  await using dataDir = await OrcaDataDir.create(locations.orcaHome, locations.profilesDir);
  const workDir = await mkdtemp(join(tmpdir(), 'slice-'));
  try {
    const output = await sliceWithOrca({
      orcaHome: locations.orcaHome,
      dataDir: dataDir.path,
      modelFile,
      machineFile: await dataDir.profileFile('machine', request.printer),
      processFile: await dataDir.profileFile('process', request.process),
      filamentFile: await dataDir.profileFile('filament', request.filament),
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
