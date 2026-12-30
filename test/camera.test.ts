import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import { migrate } from 'drizzle-orm/bun-sqlite/migrator';
import { openDatabase } from '../src/db/database.ts';
import { cameras, inspections, printers, settings } from '../src/db/schema.ts';
import { takePhoto } from '../src/printer/camera.ts';
import { type Area, areaBelow } from '../src/vision/area.ts';
import { preparePhoto } from '../src/vision/photo.ts';
import { Browser } from './browser.ts';
import { connect, URL_BASE } from './client.ts';
import { FakeCamera, grayPhoto } from './fake-camera.ts';
import { FakePrinter } from './fake-printer.ts';
import { FakePrusaLink, PASSWORD } from './fake-prusalink.ts';
import recorded from './fixtures/printer-status.json';

const machine = (name: string) => ({
  ...{ kind: 'machine', name, formerNames: [], compatiblePrinters: [] },
});
const INDEX = {
  profiles: [machine('KE'), machine('MK4S')],
  settings: { machine: [], process: [], filament: [] },
};
const ENDER = { name: 'Ender', host: '192.0.2.1', profile: 'KE', plate: 'Cool Plate' };
const PRUSA = {
  ...{ name: 'Prusa', connection: 'prusalink', host: '192.0.2.5', profile: 'MK4S' },
  ...{ plate: 'Cool Plate', secret: PASSWORD },
};
const LEFT = { x: 0, y: 25, width: 50, height: 60 };
const BUILT_IN = 'From the printer';
const FINE = { loose: 0.1, tangle: 0.1, strand: 0.1, blob: 0.1, visible: 0.9 };

let dir: string;
let ender: FakePrinter;
let prusa: FakePrusaLink;
let camera: FakeCamera;
let server: Awaited<ReturnType<typeof connect>>;
let owner: Browser;
let judged: { photos: Uint8Array[]; ownCamera?: boolean }[];
let answersOf: (ownCamera?: boolean) => typeof FINE;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'camera-test-'));
  [ender, prusa, camera, judged] = [new FakePrinter(), new FakePrusaLink(), new FakeCamera(), []];
  answersOf = () => FINE;
  await Bun.write(join(dir, 'orca/system-profiles.json'), JSON.stringify(INDEX));
  server = await connect(
    join(dir, 'orca'),
    join(dir, 'data'),
    ({ connection, secret }) =>
      connection === 'prusalink' ? prusa.connect(secret ?? undefined) : ender.connect(),
    undefined,
    undefined,
    async (photos, _about, _key, ownCamera) => {
      judged.push({ photos, ownCamera });
      return { model: 'test', answers: answersOf(ownCamera), tokens: 1, raw: { photos: [] } };
    },
  );
  const password = 'correct horse battery';
  await server.owner.choosePassword(password);
  owner = new Browser(server.anonymous, URL_BASE);
  await owner.json('POST', '/api/session', { password });
});
afterEach(async () => {
  for (const one of [ender, prusa, camera]) one.stop();
  await rm(dir, { recursive: true, force: true });
});

const add = (printer: object) => owner.json('POST', '/api/printers', printer);
const addCamera = async (name: string, { url }: FakeCamera, area?: Area): Promise<string> =>
  (await owner.json('POST', '/api/cameras', { name, url, area })).body.id;
const choose = async (printer: string, ...cameras: string[]) => {
  const { status } = await owner.json('PUT', `/api/printers/${printer}/cameras`, { cameras });
  expect(status).toBe(200);
};
const photoOf = async (name: string) => {
  const response = await server.request(`/api/printers/${name}/photo`);
  return { status: response.status, bytes: new Uint8Array(await response.arrayBuffer()) };
};
const reason = (task: Promise<unknown>) =>
  task.then(
    () => 'worked',
    (error: Error) => error.message,
  );

test('takes one picture from a JPEG and from streams, and hangs up', async () => {
  for (const mode of ['jpeg', 'stream', 'stream without lengths'] as const) {
    camera.mode = mode;
    expect(Bun.deepEquals(await takePhoto(camera.url), camera.photo)).toBe(true);
  }
  for (let i = 0; i < 100 && camera.watching; i++) await Bun.sleep(10);
  expect(camera.watching).toBe(0);
});

test('says why there is no picture, without the address', async () => {
  const url = camera.url.replace('//', '//me:my-password@');
  for (const [mode, words] of [
    ['page', 'did not send a picture'],
    ['redirect', 'cannot be reached'],
    ['silent', 'in time'],
    ['huge', 'too large'],
  ] as const) {
    camera.mode = mode;
    const why = await reason(takePhoto(url, mode === 'silent' ? 100 : 5_000));
    expect(why).toContain(words);
    expect(why).not.toMatch(/localhost|password|token|in-the-query/);
  }
  camera.stop();
  expect(await reason(takePhoto(url))).toBe('The camera cannot be reached');
});

test('signs in with the user and the password from the address', async () => {
  camera.login = 'me:p@ss word';
  expect(await reason(takePhoto(camera.url))).toContain('refuses the user or the password');
  await takePhoto(camera.url.replace('//', '//me:p%40ss%20word@'));
  expect(camera.headers.at(-1)?.get('Authorization')).toBe(`Basic ${btoa(camera.login)}`);
});

test('gives a camera to a printer without one, and the other printer keeps its own', async () => {
  await add(PRUSA);
  await add(ENDER);
  const cameras = async () =>
    (await server.call('list_printers', {})).map(
      ({ status }: { status: { camera: boolean; cameras: string[] } }) => [
        status.camera,
        ...status.cameras,
      ],
    );
  expect(await cameras()).toEqual([[false], [true, BUILT_IN]]);
  expect((await photoOf('Prusa')).status).toBe(502);

  await choose('Prusa', 'printer', await addCamera('Top', camera));
  expect(await cameras()).toEqual([
    [true, 'Top'],
    [true, BUILT_IN],
  ]);
  expect(Bun.deepEquals((await photoOf('Prusa')).bytes, camera.photo)).toBe(true);
  expect((await photoOf('Ender')).bytes).toEqual(ender.photo as Uint8Array<ArrayBuffer>);
  // The camera is another program, so it hears nothing about the printer.
  expect(
    JSON.stringify(camera.headers.map((headers) => Object.fromEntries(headers.entries()))),
  ).not.toContain(PASSWORD);

  await choose('Prusa', 'printer');
  expect((await photoOf('Prusa')).status).toBe(502);
  await choose('Ender');
  expect(await cameras()).toEqual([[false], [false]]);
  expect((await photoOf('Ender')).status).toBe(400);
});

test('agents see every camera by its name, and which one does not work', async () => {
  const dead = new FakeCamera();
  dead.stop();
  await add(ENDER);
  await add(PRUSA);
  const [top, side] = [await addCamera('Top', camera), await addCamera('Side', dead)];
  await choose('Ender', top, side, 'printer');
  const look = async (args: object) => {
    const { content, isError } = await server.client.callTool({
      ...{ name: 'get_camera_photo', arguments: { ...args } },
    });
    return { isError, content: content as { type: string; text?: string; data?: string }[] };
  };
  const { content } = await look({ printer: 'Ender' });
  expect(JSON.parse(content[0]?.text ?? '').cameras).toEqual([
    { name: 'Top' },
    { name: 'Side', problem: 'The camera cannot be reached' },
    { name: BUILT_IN },
  ]);
  expect(content.slice(1).map(({ text, data }) => text ?? data)).toEqual([
    ...['Top', camera.photo.toBase64()],
    ...[BUILT_IN, (ender.photo as Uint8Array).toBase64()],
  ]);
  const one = await look({ printer: 'Ender', camera: 'Top' });
  expect(one.content.map(({ type }) => type)).toEqual(['text', 'text', 'image']);
  // Only what watches this printer.
  await choose('Prusa', side);
  for (const [args, words] of [
    [{ printer: 'Prusa' }, 'cannot be reached'],
    [{ printer: 'Prusa', camera: 'Top' }, 'has no camera "Top"'],
    [{ printer: 'Ender', camera: 'Side' }, 'cannot be reached'],
  ] as const) {
    const { isError, content } = await look(args);
    expect(isError).toBe(true);
    expect(content[0]?.text).toContain(words);
  }
  const named = await server.request('/api/printers/Ender/photo?camera=Top');
  expect(Bun.deepEquals(new Uint8Array(await named.arrayBuffer()), camera.photo)).toBe(true);
  expect((await server.request('/api/printers/Prusa/photo?camera=Top')).status).toBe(400);
});

test('two printers share one camera, and it stays while one of them needs it', async () => {
  await add(PRUSA);
  await add(ENDER);
  const id = await addCamera('Room', camera);
  await choose('Prusa', id);
  await choose('Ender', 'printer', id);
  const list = async () => (await owner.json('GET', '/api/cameras')).body;
  expect(await list()).toMatchObject([{ name: 'Room', printers: ['Prusa', 'Ender'] }]);
  for (const name of ['Prusa', 'Ender']) {
    const response = await server.request(`/api/printers/${name}/photo?camera=Room`);
    expect(response.status).toBe(200);
  }

  // A printer with another name keeps it.
  await owner.json('PATCH', '/api/printers/Prusa', { name: 'Mini' });
  const refused = await owner.json('DELETE', `/api/cameras/${id}`);
  expect([refused.status, refused.body.error]).toEqual([
    400,
    expect.stringContaining('Room watches Mini and Ender'),
  ]);
  await choose('Mini', 'printer');
  await choose('Ender', 'printer');
  expect((await owner.json('DELETE', `/api/cameras/${id}`)).status).toBe(200);
  expect(await list()).toEqual([]);
  expect((await owner.json('GET', '/api/printers/Mini')).body.cameras).toEqual(['printer']);
});

test('refuses a choice that cannot be, and a name that is taken', async () => {
  await add(ENDER);
  const ids = [];
  for (const name of ['A', 'B', 'C']) ids.push(await addCamera(name, camera));
  const [a = '', b = '', c = ''] = ids;
  for (const [cameras, words] of [
    [['printer', a, b, c], 'cameras'],
    [[a, a], 'only once'],
    [['nothing'], 'gone'],
  ] as const) {
    const { status, body } = await owner.json('PUT', '/api/printers/Ender/cameras', { cameras });
    expect([status, body.error]).toEqual([400, expect.stringContaining(words)]);
  }
  await choose('Ender', c, a, b);
  expect((await owner.json('GET', '/api/printers/Ender')).body.cameras).toEqual([c, a, b]);
  for (const name of ['a', 'from the printer', ' ']) {
    const { status } = await owner.json('POST', '/api/cameras', { name, url: camera.url });
    expect([name, status]).toEqual([name, 400]);
  }
  expect((await owner.json('PATCH', `/api/cameras/${b}`, { name: 'A' })).status).toBe(400);
  expect((await owner.json('PATCH', `/api/cameras/${b}`, { name: 'b' })).status).toBe(200);
  const whole = { x: 0, y: 0, width: 100, height: 100 };
  for (const wrong of [
    { x: -1 },
    { x: 1 },
    { y: 1 },
    { width: 19 },
    { height: 19 },
    { width: 20.5 },
  ]) {
    const area = { ...whole, ...wrong };
    for (const [method, path, content] of [
      ['PATCH', `/api/cameras/${b}`, { area }],
      ['PATCH', '/api/printers/Ender/built-in-camera', { area }],
    ] as const) {
      expect([wrong, (await owner.json(method, path, content)).status]).toEqual([wrong, 400]);
    }
  }
});

test('nobody gets the address back, and only the owner sets, tests or assigns a camera', async () => {
  await add(PRUSA);
  const url = camera.url.replace('//', '//me:my-password@');
  const { body: added } = await owner.json('POST', '/api/cameras', { name: 'Top', url });
  const { host } = new URL(camera.url);
  expect(added).toMatchObject({ name: 'Top', area: areaBelow(30), place: host, printers: [] });
  await choose('Prusa', added.id);
  await owner.json('PATCH', `/api/cameras/${added.id}`, { area: areaBelow(10) });
  camera.mode = 'page';
  const seen = [
    ...[added, (await owner.json('GET', '/api/printers/Prusa')).body],
    ...[(await owner.json('GET', '/api/printers')).body, server.core.audit.list()],
    ...[(await owner.json('GET', '/api/cameras')).body],
    ...[(await owner.json('POST', '/api/cameras/test', { id: added.id })).body],
    await reason(server.call('get_camera_photo', { printer: 'Prusa' })),
  ];
  expect(JSON.stringify(seen)).not.toMatch(/my-password|in-the-query|"url"/);
  expect(server.core.audit.list().entries.map(({ action }) => action)).toEqual(
    expect.arrayContaining(['camera-added', 'camera-changed', 'printer-changed']),
  );
  const forAgents = [
    await server.call('list_printers', {}),
    (await server.api('GET', '/printers')).body,
    (await server.api('GET', '/printers/Prusa/photo')).body,
    server.core.audit.list(),
  ];
  expect(JSON.stringify(forAgents)).not.toContain(host);

  for (const [method, path, content] of [
    ['GET', '/cameras', undefined],
    ['POST', '/cameras', { name: 'Mine', url: camera.url }],
    ['PATCH', `/cameras/${added.id}`, { area: areaBelow(0) }],
    ['DELETE', `/cameras/${added.id}`, undefined],
    ['POST', '/cameras/test', { url: camera.url }],
    ['POST', '/cameras/test', { id: added.id }],
    ['PUT', '/printers/Prusa/cameras', { cameras: [] }],
    ['GET', '/cameras/built-in', undefined],
    ['POST', '/cameras/test', { printer: 'Prusa' }],
    ['PATCH', '/printers/Prusa/built-in-camera', { areaLive: true }],
  ] as const) {
    expect([path, (await server.api(method, path, content)).status]).toEqual([path, 403]);
  }
});

test('tests a camera before it is saved, and the saved one', async () => {
  const send = (content: object) => owner.fetch('POST', '/api/cameras/test', { ...content });
  const fresh = await send({ url: camera.url });
  expect(fresh.headers.get('Content-Type')).toBe('image/jpeg');
  expect(fresh.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(Bun.deepEquals(new Uint8Array(await fresh.arrayBuffer()), camera.photo)).toBe(true);
  const id = await addCamera('Top', camera);
  expect((await send({ id })).status).toBe(200);
  expect(await (await send({})).json()).toMatchObject({
    error: expect.stringContaining('Enter the address'),
  });
  for (const url of ['camera.local', 'rtsp://me:my-password@192.0.2.3/', 'file:///etc/passwd']) {
    for (const { status, body } of [
      await owner.json('POST', '/api/cameras/test', { url }),
      await owner.json('PATCH', `/api/cameras/${id}`, { url }),
      await owner.json('POST', '/api/cameras', { name: 'Other', url }),
    ]) {
      expect([url, status, body.error]).toEqual([
        url,
        400,
        expect.stringContaining('whole address'),
      ]);
      expect(body.error).not.toContain('my-password');
    }
  }
});

test('choosing cameras keeps the connection to the printer', async () => {
  await add(PRUSA);
  const before = (await server.core.printers.get('Prusa')).device;
  await choose('Prusa', await addCamera('Top', camera));
  expect((await server.core.printers.get('Prusa')).device).toBe(before);
});

describe('the monitoring', () => {
  let news: { title: string; body: string }[];

  beforeEach(async () => {
    news = [];
    server.core.inspections.onNews = (one) => news.push(one);
    // Only for this server, the usual times stay as they are.
    const timing = { tickMs: 1, betweenPhotosMs: 0, secondLookMs: 0 };
    Object.assign(server.core.inspections, { timing });
    await add(ENDER);
    ender.photo = grayPhoto(150);
    const heat = { nozzleTemp: '220', targetNozzleTemp: 220 };
    ender.status = { ...recorded, ...heat, layer: 1, TotalLayer: 15 };
    await owner.json('PATCH', '/api/printers/Ender/built-in-camera', { area: areaBelow(20) });
    const monitoring = { on: true, key: 'key', photos: 3 };
    await owner.json('PATCH', '/api/settings', { monitoring });
  });
  afterEach(() => {
    setSystemTime();
  });

  const later = () => setSystemTime(new Date(Date.now() + 10 * 60_000));
  const latest = async () => (await owner.json('GET', '/api/inspections')).body.entries[0];

  test('asks about each camera on its own, with its area and the right words', async () => {
    const second = new FakeCamera(grayPhoto(200));
    try {
      const top = await addCamera('Top', camera, areaBelow(0));
      const side = await addCamera('Side', second, LEFT);
      await choose('Ender', side, 'printer', top);
      const { body } = await owner.json('POST', '/api/inspections', { printer: 'Ender' });
      expect(body).toMatchObject({
        ...{ problem: null, photos: 9, tokens: 3 },
        cameras: [
          { name: 'Side', own: true, photos: 3, problem: null, answers: FINE },
          { name: BUILT_IN, own: false, photos: 3 },
          { name: 'Top', own: true, photos: 3 },
        ],
      });
      const expected = [
        await preparePhoto(second.photo, LEFT),
        await preparePhoto(ender.photo as Uint8Array, areaBelow(20)),
        await preparePhoto(camera.photo, areaBelow(0)),
      ];
      for (const [i, own] of [true, false, true].entries()) {
        const { photos = [] } =
          judged.find((one) => Bun.deepEquals(one.photos[0], expected[i])) ?? {};
        expect(photos).toHaveLength(3);
        expect(judged.find((one) => one.photos === photos)?.ownCamera).toBe(own);
        for (const number of [i * 3, i * 3 + 2]) {
          const file = await server.request(`/api/inspections/${body.id}/photos/${number}`);
          const bytes = new Uint8Array(await file.arrayBuffer());
          expect(Bun.deepEquals(bytes, expected[i])).toBe(true);
        }
      }

      // Asked again it still knows whose photos they are, whatever watches the printer now.
      await choose('Ender', 'printer');
      judged = [];
      const again = await owner.json('POST', `/api/inspections/${body.id}/again`, {});
      expect(again.body.tokens).toBe(3);
      expect(judged.map(({ ownCamera, photos }) => [ownCamera, photos.length])).toEqual([
        [true, 3],
        [false, 3],
        [true, 3],
      ]);
    } finally {
      second.stop();
    }
  });

  test('a problem that only one camera sees counts, and the photos of two never add up', async () => {
    await choose('Ender', 'printer', await addCamera('Top', camera));
    answersOf = (own) => ({ ...FINE, blob: own ? 0.9 : 0.2 });
    await server.core.inspections.look();
    expect(judged).toHaveLength(4);
    expect(news).toMatchObject([{ title: expect.stringContaining('may have a problem') }]);
    expect(await latest()).toMatchObject({
      ...{ answers: { blob: 0.9 }, reported: true },
      cameras: [{ answers: { blob: 0.2 } }, { answers: { blob: 0.9 } }],
    });
    // The rule for two photos is applied to the photos of one camera, so each request has only those.
    expect(judged.every(({ photos }) => photos.length === 3)).toBe(true);
  });

  test('one dead camera of three does not stop the check, and the owner hears it once', async () => {
    const dead = new FakeCamera();
    dead.stop();
    const [top, side] = [await addCamera('Top', camera), await addCamera('Side', dead)];
    await choose('Ender', 'printer', top, side);
    for (let i = 1; i <= 5; i++) {
      await server.core.inspections.look();
      expect(news).toHaveLength(i < 3 ? 0 : 1);
      later();
    }
    expect(news).toMatchObject([
      {
        title: expect.stringContaining('one camera less'),
        body: expect.stringContaining('Side: The camera cannot be reached'),
      },
    ]);
    expect(await latest()).toMatchObject({
      ...{ problem: null, answers: FINE, photos: 6 },
      cameras: [
        { name: BUILT_IN, photos: 3, problem: null },
        { name: 'Top', photos: 3, problem: null },
        { name: 'Side', photos: 0, answers: null, problem: 'The camera cannot be reached' },
      ],
    });

    // Now none works, and that is a failed check.
    camera.mode = 'page';
    ender.photo = undefined;
    for (let i = 0; i < 4; i++) {
      await server.core.inspections.look();
      later();
    }
    const last = await latest();
    expect(last).toMatchObject({ answers: null, photos: 0 });
    expect(last.problem).toContain('Top: The camera did not send a picture');
    expect(news.slice(1)).toMatchObject([{ title: expect.stringContaining('cannot check it') }]);
  });

  test('three cameras with five photos each are fifteen photos', async () => {
    const [top, side] = [
      await addCamera('Top', camera, areaBelow(0)),
      await addCamera('Side', camera, LEFT),
    ];
    await choose('Ender', 'printer', top, side);
    await owner.json('PATCH', '/api/settings', { monitoring: { photos: 5 } });
    const { body } = await owner.json('POST', '/api/inspections', { printer: 'Ender' });
    expect(body).toMatchObject({
      photos: 15,
      cameras: [{ photos: 5 }, { photos: 5 }, { photos: 5 }],
    });
    const last = await server.request(`/api/inspections/${body.id}/photos/14`);
    const expected = await preparePhoto(camera.photo, LEFT);
    expect(Bun.deepEquals(new Uint8Array(await last.arrayBuffer()), expected)).toBe(true);
    expect((await server.request(`/api/inspections/${body.id}/photos/15`)).status).toBe(400);
    const { content } = await server.client.callTool({
      ...{ name: 'get_checks', arguments: { id: body.id } },
    });
    expect(content).toHaveLength(16);
    judged = [];
    await owner.json('POST', `/api/inspections/${body.id}/again`, {});
    expect(judged.map(({ ownCamera, photos }) => [ownCamera, photos.length])).toEqual([
      [false, 5],
      [true, 5],
      [true, 5],
    ]);
  });

  test('only the owner chooses the number of photos, from one to five', async () => {
    for (const photos of [0, 6, 2.5]) {
      const { status } = await owner.json('PATCH', '/api/settings', { monitoring: { photos } });
      expect([photos, status]).toEqual([photos, 400]);
    }
    for (const photos of [1, 5]) {
      const { body } = await owner.json('PATCH', '/api/settings', { monitoring: { photos } });
      expect(body.monitoring.photos).toBe(photos);
    }
    const agent = await server.api('PATCH', '/settings', { monitoring: { photos: 3 } });
    expect(agent.status).toBe(403);
  });

  test('a camera that works again starts to count from zero', async () => {
    const id = await addCamera('Top', camera);
    await choose('Ender', 'printer', id);
    for (const mode of ['page', 'page', 'jpeg', 'page', 'page'] as const) {
      camera.mode = mode;
      await server.core.inspections.look();
      later();
    }
    expect(news).toEqual([]);
  });
});

test('the camera in a printer has an area too, also while it is not ticked', async () => {
  await add(ENDER);
  await add(PRUSA);
  const list = async () => (await owner.json('GET', '/api/cameras/built-in')).body;
  const shown = { printer: 'Ender', area: areaBelow(30), areaLive: false, used: true };
  const path = '/api/printers/Ender/built-in-camera';
  ender.photo = grayPhoto(150);
  // The Prusa says that it has none.
  expect(await list()).toEqual([shown]);
  expect((await owner.json('PATCH', path, { area: LEFT })).status).toBe(200);
  await choose('Ender');
  expect(await list()).toEqual([{ ...shown, area: LEFT, used: false }]);
  const picture = await owner.fetch('POST', '/api/cameras/test', { printer: 'Ender' });
  expect(Bun.deepEquals(new Uint8Array(await picture.arrayBuffer()), ender.photo)).toBe(true);
  // The rest of the printer does not touch it.
  await owner.json('PATCH', '/api/printers/Ender', { name: 'Workshop' });
  expect((await owner.json('GET', '/api/printers/Workshop')).body.area).toEqual(LEFT);
  expect(server.core.audit.list().entries.map(({ subject }) => subject)).toContain(
    'Ender, area of its camera',
  );
});

/** A database as an older version left it. */
async function databaseUntil(last: number, data: string): Promise<Database> {
  const old = join(dir, `migrations-${last}`);
  await cp(join(import.meta.dir, '../src/db/migrations'), old, { recursive: true });
  const journal = join(old, 'meta/_journal.json');
  const { entries, ...rest } = await Bun.file(journal).json();
  const earlier = entries.filter(({ idx }: { idx: number }) => idx <= last);
  await Bun.write(journal, JSON.stringify({ ...rest, entries: earlier }));
  await Bun.write(join(data, 'keep'), '');
  const client = new Database(join(data, 'seal.db'), { create: true });
  migrate(drizzle({ client }), { migrationsFolder: old });
  return client;
}

test('the live view hears which part to show, and agents still get the whole picture', async () => {
  await add(ENDER);
  ender.photo = grayPhoto(150);
  const id = await addCamera('Top', camera, LEFT);
  await choose('Ender', 'printer', id);
  const status = async () => (await owner.json('GET', '/api/printers')).body[0].status;
  expect(await status()).not.toHaveProperty('liveAreas');
  await owner.json('PATCH', `/api/cameras/${id}`, { areaLive: true });
  expect((await status()).liveAreas).toEqual({ Top: LEFT });
  await owner.json('PATCH', '/api/printers/Ender/built-in-camera', { areaLive: true });
  expect((await status()).liveAreas).toEqual({ [BUILT_IN]: areaBelow(30), Top: LEFT });
  const response = await server.request('/api/printers/Ender/photo?camera=Top');
  expect(Bun.deepEquals(new Uint8Array(await response.arrayBuffer()), camera.photo)).toBe(true);
});

test('what was cut off at the top becomes the area', async () => {
  const data = join(dir, 'cut');
  const client = await databaseUntil(14, data);
  client.run(
    "INSERT INTO printers (name, connection, host, profile, plate) VALUES ('Old', 'creality', '192.0.2.9', 'KE', 'Cool Plate')",
  );
  client.run("INSERT INTO cameras (id, name, url, cut_percent) VALUES ('c', 'Top', 'x', 10)");
  client.run(
    `INSERT INTO settings (name, value) VALUES ('monitoring', '{"on":true,"key":"k","cutPercent":42}')`,
  );
  client.close();
  const db = await openDatabase(data);
  expect(db.select().from(printers).get()?.area).toEqual(areaBelow(42));
  expect(db.select().from(cameras).get()).toMatchObject({ url: 'x', area: areaBelow(10) });
  expect(db.select().from(settings).get()?.value as unknown).toEqual({ on: true, key: 'k' });
});

test('printers from before the cameras stay as they are', async () => {
  const data = join(dir, 'before');
  const client = await databaseUntil(13, data);
  client.run(
    "INSERT INTO printers (name, connection, host, secret, profile, plate) VALUES ('Old', 'prusalink', '192.0.2.9', 'x', 'MK4S', 'Cool Plate')",
  );
  client.run(
    "INSERT INTO inspections (id, at, printer, file, layer, photos, answers, reported) VALUES ('old', '2026-12-29T10:00:00.000Z', 'Old', 'a.gcode', 1, 3, '{\"loose\":0.1}', 0)",
  );
  client.close();

  const db = await openDatabase(data);
  expect(db.select().from(printers).all()).toMatchObject([
    { name: 'Old', host: '192.0.2.9', secret: 'x', cameras: ['printer'], area: areaBelow(30) },
  ]);
  expect(db.select().from(inspections).all()).toMatchObject([
    { id: 'old', photos: 3, answers: { loose: 0.1 }, cameras: null },
  ]);
});
