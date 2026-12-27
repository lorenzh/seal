import { join } from 'node:path';
import type { Plate } from './plates.ts';

const TIMEOUT_MS = 10 * 60 * 1000;

export type OrcaRun = {
  orcaHome: string;
  dataDir: string;
  modelFile: string;
  machineFile: string;
  processFile: string;
  filamentFile: string;
  plate: Plate;
  outputDir: string;
};

export type OrcaOutput = {
  gcodeFile: string;
  orcaVersion: string;
  printSeconds: number;
  filamentMillimeters: number;
  filamentGrams: number;
};

/** Orca refused or failed to slice. The message carries what Orca printed. */
export class OrcaError extends Error {
  override name = 'OrcaError';
}

export async function runOrca(run: OrcaRun): Promise<OrcaOutput> {
  const orca = Bun.spawn(
    [
      join(run.orcaHome, 'AppRun'),
      ...['--datadir', run.dataDir],
      ...['--load-settings', `${run.machineFile};${run.processFile}`],
      ...['--load-filaments', run.filamentFile],
      ...['--curr-bed-type', run.plate],
      // Centre the model like the desktop does on import. Left alone, the CLI also turns it by 90
      // degrees on bed slingers, which changes the toolpath.
      ...['--arrange', '1', '--align-to-y-axis=0'],
      ...['--slice', '0', '--export-statistics', '--outputdir', run.outputDir],
      run.modelFile,
    ],
    {
      cwd: run.outputDir,
      // Orca wants to write to its home, so it gets the throwaway directory.
      env: { ...Bun.env, HOME: run.dataDir, XDG_RUNTIME_DIR: run.dataDir },
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: TIMEOUT_MS,
      killSignal: 'SIGKILL',
    },
  );
  const [stdout, stderr] = await Promise.all([orca.stdout.text(), orca.stderr.text(), orca.exited]);

  if (orca.exitCode !== 0) {
    const reason = orca.signalCode ? `was killed (${orca.signalCode})` : 'failed';
    const summary = await readErrorSummary(run.outputDir);
    const output = [summary, stderr.trim(), stdout.trim()].filter(Boolean).join('\n');
    throw new OrcaError(`Orca ${reason}:\n${output}`);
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

async function readErrorSummary(outputDir: string): Promise<string> {
  const file = Bun.file(join(outputDir, 'result.json'));
  return (await file.exists()) ? (await file.json()).error_string : '';
}
