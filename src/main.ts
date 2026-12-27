import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { SliceError, slice } from './core/slice.ts';
import { OrcaError } from './orca/cli.ts';

const USAGE = `Usage: slice --model FILE.stl --printer NAME --process NAME --filament NAME --plate NAME

Slices one STL, writes the G-code to $SLICER_DATA/gcode and prints the result as JSON.`;

class UsageError extends Error {}

async function main(args: string[]): Promise<void> {
  const { values, positionals } = parseCommandLine(args);
  if (values.help) return console.log(USAGE);
  if (positionals.length !== 1 || positionals[0] !== 'slice') throw new UsageError(USAGE);

  const { model, printer, process, filament, plate } = values;
  if (!model || !printer || !process || !filament || !plate) throw new UsageError(USAGE);

  const data = Bun.env.SLICER_DATA ?? 'data';
  const orcaHome = Bun.env.ORCA_HOME;
  if (!orcaHome) throw new UsageError('ORCA_HOME is not set. Run this in the container.');

  const result = await slice(
    { modelFile: model, printer, process, filament, plate },
    { orcaHome, profilesDir: join(data, 'profiles'), outputDir: join(data, 'gcode') },
  );
  console.log(JSON.stringify(result, null, 2));
}

function parseCommandLine(args: string[]) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      options: {
        model: { type: 'string' },
        printer: { type: 'string' },
        process: { type: 'string' },
        filament: { type: 'string' },
        plate: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new UsageError(`${(error as Error).message}\n\n${USAGE}`);
  }
}

try {
  await main(Bun.argv.slice(2));
} catch (error) {
  const expected =
    error instanceof UsageError || error instanceof SliceError || error instanceof OrcaError;
  if (!expected) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
