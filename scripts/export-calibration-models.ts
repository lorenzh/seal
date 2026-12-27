import { mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Orca's test models are in formats only Orca reads. This writes them as STL while the image is built.
const [orcaHome, target] = Bun.argv.slice(2);
if (!orcaHome || !target)
  throw new Error('Usage: export-calibration-models.ts <orca home> <target>');

const models = join(orcaHome, 'resources/calib');
await mkdir(join(target, 'flow'), { recursive: true });

const temperature = await exportStl('temperature_tower/temperature_tower.drc');
await rename(only(temperature), join(target, 'temperature.stl'));
const pressureAdvance = await exportStl('pressure_advance/tower_with_seam.drc');
await rename(only(pressureAdvance), join(target, 'pressure_advance.stl'));

const pads = await exportStl('filament_flow/Orca-LinearFlow.3mf');
for (const pad of pads) {
  // The name says how much the pad adds to the flow ratio, with m for minus.
  const modifier = /_flowrate_(m?[\d.]+)\.stl$/.exec(pad)?.[1];
  if (!modifier) throw new Error(`Orca exported an unknown pad: ${pad}`);
  await rename(pad, join(target, 'flow', `${modifier.replace('m', '-')}.stl`));
}
if (pads.length !== 11) throw new Error(`Expected 11 flow pads, got ${pads.length}`);

async function exportStl(model: string): Promise<string[]> {
  const dir = await mkdtemp(join(tmpdir(), 'models-'));
  const args = ['--datadir', join(dir, 'data'), '--export-stls', dir, '--outputdir', dir];
  const orca = Bun.spawn([join(orcaHome as string, 'AppRun'), ...args, join(models, model)], {
    cwd: dir,
    env: { ...Bun.env, HOME: dir },
  });
  if ((await orca.exited) !== 0) throw new Error(`Orca could not export ${model}`);
  await rm(join(dir, 'result.json'), { force: true });
  return (await readdir(dir))
    .filter((name) => name.endsWith('.stl'))
    .map((name) => join(dir, name));
}

function only(files: string[]): string {
  if (files.length !== 1 || !files[0]) throw new Error(`Expected one model, got ${files.length}`);
  return files[0];
}
