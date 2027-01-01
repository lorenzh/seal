import { expect, test } from 'bun:test';
import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { actAs } from '../src/core/actor.ts';
import { connect, FIXTURES } from './client.ts';

/** Stands in for Orca, and slices once the file `go` exists. */
const orcaThatWaits = (go: string) => `#!/bin/bash
while [ $# -gt 0 ]; do [ "$1" = --outputdir ] && out="$2"; shift; done
until [ -e '${go}' ]; do sleep 0.02; done
cat > "$out/plate_1.gcode" <<END
; CONFIG_BLOCK_START
; layer_height = 0.2
; nozzle_temperature = 220
; nozzle_temperature_initial_layer = 220
; textured_plate_temp = 55
; textured_plate_temp_initial_layer = 55
END
echo '{"generator":"OrcaSlicer 2.5.5","summary":{"time":100,"filaments":[{"length":100,"weight":2}]}}' > "$out/plate_1.statistics.json"
`;

test('a job that waits is sliced although its profile was deleted meanwhile', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'queue-test-'));
  try {
    const [orca, data, go] = [join(dir, 'orca'), join(dir, 'data'), join(dir, 'go')];
    const system = (kind: string, name: string) => ({
      ...{ vendor: 'V', kind, name, formerNames: [], compatiblePrinters: [] },
    });
    const index = {
      profiles: [system('machine', 'KE'), system('process', 'S'), system('filament', 'PLA')],
      settings: { machine: [], process: [], filament: [] },
    };
    await Bun.write(join(orca, 'system-profiles.json'), JSON.stringify(index));
    await mkdir(join(orca, 'resources/profiles'), { recursive: true });
    await Bun.write(join(orca, 'AppRun'), orcaThatWaits(go));
    await chmod(join(orca, 'AppRun'), 0o755);
    const own = { type: 'filament', name: 'My PLA', inherits: 'PLA', from: 'User' };
    await Bun.write(join(data, 'profiles/filament/My PLA.json'), JSON.stringify(own));

    const { core } = await connect(orca, data);
    const bracket = await Bun.file(join(FIXTURES, 'bracket.stl')).bytes();
    const { id: modelId } = await core.models.add('bracket.stl', bracket);
    const choice = { printer: 'KE', process: 'S', plate: 'Textured PEI Plate' as const, modelId };
    const first = await core.jobs.start({ ...choice, filament: 'PLA' });
    const waiting = await core.jobs.start({ ...choice, filament: 'My PLA' });
    await actAs('owner', () => core.cleanup.removeProfile('filament', 'My PLA'));
    await Bun.write(go, '');
    for (const { id } of [first, waiting]) {
      while (['queued', 'running'].includes((await core.jobs.get(id)).status)) await Bun.sleep(20);
      expect(await core.jobs.get(id)).toMatchObject({ status: 'done' });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
