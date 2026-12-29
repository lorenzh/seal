import { join } from 'node:path';
import type { ProfileKind } from './data-dir.ts';
import type { Plate } from './plates.ts';

const TIMEOUT_MS = 10 * 60 * 1000;

/** Orca refused or failed. The message carries what Orca printed. */
export class OrcaError extends Error {
  override name = 'OrcaError';
}

/** `settings` are process settings for this part only. */
export type PlacedPart = { file: string; settings: Record<string, string> };

export type SliceRun = {
  orcaHome: string;
  dataDir: string;
  /** Model files for Orca to arrange, one for every piece, or parts that already have their place. */
  model: string[] | PlacedPart[];
  machineFile: string;
  processFile: string;
  filamentFile: string;
  plate: Plate;
  outputDir: string;
  /** Also writes a 3MF with the G-code under this name into `outputDir`. */
  packageName?: string;
};

export type SliceOutput = {
  gcodeFile: string;
  orcaVersion: string;
  printSeconds: number;
  filamentMillimeters: number;
  filamentGrams: number;
};

export async function sliceWithOrca(run: SliceRun): Promise<SliceOutput> {
  await runOrca(run.orcaHome, run.dataDir, run.outputDir, [
    ...['--load-settings', `${run.machineFile};${run.processFile}`],
    ...['--load-filaments', run.filamentFile],
    ...['--curr-bed-type', run.plate],
    ...['--slice', '0', '--export-statistics', '--outputdir', run.outputDir],
    ...(run.packageName ? ['--export-3mf', run.packageName] : []),
    ...(areFiles(run.model)
      ? // Centre a single model like the desktop does on import. Left alone, the CLI also turns it by 90
        // degrees on bed slingers, which changes the toolpath.
        ['--arrange', '1', '--align-to-y-axis=0', ...run.model]
      : ['--load-assemble-list', await writePartList(run.model, run.dataDir)]),
  ]);

  // Orca puts what does not fit on more plates.
  if (await Bun.file(join(run.outputDir, 'plate_2.gcode')).exists()) {
    throw new OrcaError('This does not fit on one plate. Take fewer or smaller pieces');
  }

  const statistics = await Bun.file(join(run.outputDir, 'plate_1.statistics.json')).json();
  const [filament] = statistics.summary.filaments;
  return {
    gcodeFile: join(run.outputDir, 'plate_1.gcode'),
    orcaVersion: String(statistics.generator).replace('OrcaSlicer ', ''),
    printSeconds: statistics.summary.time,
    filamentMillimeters: filament.length,
    filamentGrams: filament.weight,
  };
}

function areFiles(model: SliceRun['model']): model is string[] {
  return typeof model[0] === 'string';
}

async function writePartList(parts: PlacedPart[], dir: string): Promise<string> {
  const objects = parts.map(({ file, settings }) => ({
    ...{ path: file, count: 1, filaments: [1], pos_x: [0], pos_y: [0], pos_z: [0] },
    print_params: settings,
  }));
  const file = join(dir, 'parts.json');
  const plate = { plate_name: 'plate', need_arrange: false, objects };
  await Bun.write(file, JSON.stringify({ plates: [plate] }));
  return file;
}

export type SettingValue = string | string[];

/**
 * Returns every setting as Orca reads it from one profile, inherited values included. Settings of
 * the other kinds are in there too, with Orca's defaults.
 */
export async function readWithOrca(
  orcaHome: string,
  dataDir: string,
  kind: ProfileKind,
  profileFile: string,
): Promise<Record<string, SettingValue>> {
  const output = join(dataDir, 'exported-settings.json');
  const load = kind === 'filament' ? '--load-filaments' : '--load-settings';
  await runOrca(orcaHome, dataDir, dataDir, [load, profileFile, '--export-settings', output]);
  return Bun.file(output).json();
}

async function runOrca(
  orcaHome: string,
  dataDir: string,
  workDir: string,
  args: string[],
): Promise<void> {
  const orca = Bun.spawn([join(orcaHome, 'AppRun'), '--datadir', dataDir, ...args], {
    cwd: workDir,
    // Orca wants to write to its home, so it gets the throwaway directory.
    env: { ...Bun.env, HOME: dataDir, XDG_RUNTIME_DIR: dataDir },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: TIMEOUT_MS,
    killSignal: 'SIGKILL',
  });
  const [stdout, stderr] = await Promise.all([orca.stdout.text(), orca.stderr.text(), orca.exited]);
  if (orca.exitCode === 0) return;

  const reason = orca.signalCode ? `was killed (${orca.signalCode})` : 'failed';
  const summary = await readErrorSummary(workDir);
  const output = [summary, stderr.trim(), stdout.trim()].filter(Boolean).join('\n');
  throw new OrcaError(`Orca ${reason}:\n${output}`);
}

async function readErrorSummary(workDir: string): Promise<string> {
  const file = Bun.file(join(workDir, 'result.json'));
  return (await file.exists()) ? (await file.json()).error_string : '';
}
