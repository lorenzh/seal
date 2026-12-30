import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { actAs } from '../src/core/actor.ts';
import { Mesh } from '../src/core/stl.ts';
import { connect } from './client.ts';
import { FakePrinter } from './fake-printer.ts';

const { ORCA_HOME = '' } = Bun.env;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PRINTER = {
  ...{ name: 'Ender', host: '192.0.2.1', profile: 'Creality Ender-3 V3 KE 0.4 nozzle' },
  plate: 'Textured PEI Plate',
};
const SETUP = { printer: 'Ender', process: '0.20mm Standard @Creality Ender3V3KE' };

test('cuts a model at two heights', () => {
  // A wedge: 10 wide at the bottom, an edge at the top, 20 high.
  const [a, b, c, d, e, f] = [
    ...[
      [0, 0, 0],
      [10, 0, 0],
      [10, 10, 0],
      [0, 10, 0],
    ],
    ...[
      [0, 0, 20],
      [0, 10, 20],
    ],
  ] as [number, number, number][];
  const faces = [
    [a, c, b],
    [a, d, c],
    [a, b, e],
    [d, f, c],
    [b, c, f],
    [b, f, e],
    [a, e, f],
    [a, f, d],
  ];
  const wedge = new Mesh(faces as Mesh['triangles']);
  const cut = wedge.between(5, 15);
  expect(cut.bounds()).toEqual({ min: [0, 0, 5], max: [7.5, 10, 15] });

  const placed = Mesh.read(cut.placedAt(100, 50).write()).bounds();
  expect(placed).toEqual({ min: [96.25, 45, 0], max: [103.75, 55, 10] });
});

describe.skipIf(!ORCA_HOME)('calibration', () => {
  let dir: string;
  let printer: FakePrinter;
  let server: Awaited<ReturnType<typeof connect>>;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'calibration-'));
    printer = new FakePrinter();
    await Bun.write(join(dir, 'printers.json'), JSON.stringify([PRINTER]));
    server = await connect(ORCA_HOME, dir, () => printer.connect());
    for (const name of ['Mine @KE', 'Other @KE']) {
      await server.call('save_profile', {
        ...{ kind: 'filament', name, inherits: 'CR-PLA @Ender-3 V3 KE-all', revision: null },
        settings: { nozzle_temperature_initial_layer: ['225'] },
        reason: 'For the test',
      });
    }
  });
  afterAll(async () => {
    printer.stop();
    await rm(dir, { recursive: true, force: true });
  });
  const addPhoto = (id: string, photo: Uint8Array<ArrayBuffer>, type = 'image/jpeg') =>
    server.request(`/api/calibrations/${id}/photos`, {
      ...{ method: 'POST', body: photo, headers: { 'Content-Type': type } },
    });
  const filament = async (name: string) =>
    (await server.api('GET', `/profiles/filament/${encodeURIComponent(name)}`)).body;

  test('goes from the print over a photo and a suggestion to the profile', async () => {
    const start = { ...SETUP, filament: 'Mine @KE', test: 'temperature' };
    const { id, jobId, before } = await server.call('start_calibration', start);
    const { id: neighbor } = await server.call('start_calibration', start);
    expect(before).toBe(220);
    const job = await server.call('get_job', { id: jobId });
    expect(job).toMatchObject({ status: 'done', modelName: 'Temperature Mine.stl' });

    expect((await addPhoto(id, new Uint8Array([1, 2, 3, 4]))).status).toBe(400);
    expect((await addPhoto(id, JPEG, 'text/plain')).status).toBe(400);
    expect((await addPhoto(id, JPEG)).status).toBe(200);
    const seen = await server.client.callTool({ name: 'get_calibration', arguments: { id } });
    expect(seen.content[1]).toEqual({
      ...{ type: 'image', data: JPEG.toBase64(), mimeType: 'image/jpeg' },
    });

    const reason = 'No strings, sharp overhangs';
    expect(server.call('suggest_calibration', { id, value: 212, reason })).rejects.toThrow(
      'not 212',
    );
    await server.call('suggest_calibration', { id, value: 210, reason });
    expect((await filament('Mine @KE')).settings.nozzle_temperature).toEqual(['220']);

    expect(server.call('accept_calibration', { id: neighbor })).rejects.toThrow(
      'suggest_calibration first',
    );
    await server.call('accept_calibration', { id });
    const changed = await filament('Mine @KE');
    expect(changed.ownSettings).toMatchObject({
      nozzle_temperature: ['210'],
      nozzle_temperature_initial_layer: ['215'],
    });
    const history = await server.api('GET', '/profiles/filament/Mine%20%40KE/history');
    expect(history.body[0].reason).toBe(`Calibrate temperature: 210. ${reason}`);
    const { body: finished } = await server.api('GET', '/calibrations?filament=Mine%20%40KE');
    expect(finished.map((entry: { id: string }) => entry.id)).toEqual([neighbor, id]);
    expect(finished[1].result).toMatchObject({ value: 210, revision: changed.revision });
    expect(finished[0]).not.toHaveProperty('result');
    expect((await filament('Other @KE')).settings.nozzle_temperature).toEqual(['220']);
  }, 120_000);

  test('a new photo asks for a new suggestion', async () => {
    const start = { ...SETUP, filament: 'Other @KE', test: 'pressure_advance' };
    const { id } = await server.call('start_calibration', start);
    await addPhoto(id, JPEG);
    await server.call('suggest_calibration', { id, value: 0.046, reason: 'Sharp at 23 mm' });
    const saved = await server.api('POST', `/calibrations/${id}/result`, { value: 0.044 });
    expect(saved.body.result.value).toBe(0.044);
    const { suggestion, photos } = JSON.parse(await (await addPhoto(id, JPEG)).text());
    expect([suggestion, photos.length]).toEqual([undefined, 2]);
    const photo = `/calibrations/${id}/photos/${photos[0]}`;
    expect((await server.api('DELETE', photo)).status).toBe(403);
    actAs('owner', () =>
      server.core.settings.change({ tools: { delete_calibration_photo: true } }),
    );
    const removed = await server.api('DELETE', photo);
    expect(removed.body.photos).toEqual([photos[1]]);
    const gone = await server.request(`/api/calibrations/${id}/photos/${photos[0]}`);
    expect(gone.status).toBe(400);
  }, 120_000);

  test('keeps the confirmation for the print and refuses profiles of Orca', async () => {
    const own = { ...SETUP, filament: 'Other @KE', test: 'flow' };
    const { jobId } = await server.call('start_calibration', own);
    await server.call('get_job', { id: jobId });
    const spool = { name: 'White', filamentProfile: 'Other @KE', remainingGrams: 500 };
    const { id: spoolId } = await server.call('save_spool', spool);
    const plan = await server.print({ jobId, printer: 'Ender', spoolId });
    expect(plan.started).toBe(false);
    expect(printer.uploads.size).toBe(0);

    const system = { ...own, filament: 'CR-PLA @Ender-3 V3 KE-all' };
    expect(server.call('start_calibration', system)).rejects.toThrow('comes with Orca');
  }, 120_000);
});
