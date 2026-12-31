import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from 'bun:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decode, encode } from 'jpeg-js';
import { actAs } from '../src/core/actor.ts';
import { Inspections } from '../src/core/inspections.ts';
import type { Monitoring } from '../src/core/settings.ts';
import { settings } from '../src/db/schema.ts';
import { PrinterError } from '../src/printer/printer.ts';
import { areaBelow } from '../src/vision/area.ts';
import { preparePhoto, sharpness, viewsOf } from '../src/vision/photo.ts';
import { judge, QUESTIONS, type Question, VisionError } from '../src/vision/typesafe.ts';
import { connect } from './client.ts';
import { FakePrinter } from './fake-printer.ts';
import recorded from './fixtures/printer-status.json';

const KEY = 'ts-secret-key';
const FINE = { loose: 0.1, tangle: 0.05, strand: 0.2, blob: 0.1, visible: 0.9 };

/** White above and black below. */
function photo(width = 640, height = 480): Uint8Array<ArrayBuffer> {
  const data = Buffer.alloc(width * height * 4, 0);
  data.fill(255, 0, (width * height * 4) / 4);
  return new Uint8Array(encode({ data, width, height }, 90).data);
}

/** Dark lines across a bright picture, with soft edges of that many rows. */
function stripes(soft: number, width = 640, height = 480): Uint8Array<ArrayBuffer> {
  const data = Buffer.alloc(width * height * 4, 255);
  for (let y = 0; y < height; y++) {
    const distance = Math.abs((y % 40) - 20) - 10;
    const share = soft ? Math.min(1, Math.max(0, distance / soft + 0.5)) : distance > 0 ? 1 : 0;
    for (let x = 0; x < width; x++)
      data.fill(40 + share * 180, (y * width + x) * 4, (y * width + x) * 4 + 3);
  }
  return new Uint8Array(encode({ data, width, height }, 90).data);
}

describe('the monitoring', () => {
  let dir: string;
  let printer: FakePrinter;
  let server: Awaited<ReturnType<typeof connect>>;
  let inspections: Inspections;
  let answers: (Record<Question, number> | Error)[];
  let asked: { photos: number; about: string; key: string }[];
  let news: string[];

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'inspections-test-'));
    printer = new FakePrinter();
    printer.photo = photo();
    layer(1);
    [answers, asked, news] = [[], [], []];
    const machine = { kind: 'machine', name: 'KE', formerNames: [], compatiblePrinters: [] };
    const index = { profiles: [machine], settings: { machine: [], process: [], filament: [] } };
    await Bun.write(join(dir, 'orca/system-profiles.json'), JSON.stringify(index));
    const ender = { name: 'Ender', host: '192.0.2.1', profile: 'KE', plate: 'Cool Plate' };
    await Bun.write(join(dir, 'data/printers.json'), JSON.stringify([ender]));
    server = await connect(
      join(dir, 'orca'),
      join(dir, 'data'),
      () => printer.connect(),
      undefined,
      undefined,
      async () => ({
        ...{ model: 'jev-test', answers: FINE, tokens: 900, raw: { photos: [{ usage: 900 }] } },
      }),
    );
    server.core.guard.onNews = ({ title }) => news.push(title);
    inspections = open();
    change({ on: true, key: KEY });
  });
  /** Like the server does when it starts. */
  function open(): Inspections {
    const { db, printers, settings, guard } = server.core;
    const opened = new Inspections(
      ...([db, join(dir, 'photos'), printers, settings, guard] as const),
      async (photos, about, key) => {
        asked.push({ photos: photos.length, about, key });
        const next = answers.shift() ?? FINE;
        if (next instanceof Error) throw next;
        return { model: 'jev-test', answers: next, tokens: 900, raw: { photos: [{ usage: 900 }] } };
      },
      { tickMs: 1, betweenPhotosMs: 0, secondLookMs: 0 },
    );
    opened.onNews = ({ title }) => news.push(title);
    return opened;
  }
  afterEach(async () => {
    setSystemTime();
    printer.stop();
    await rm(dir, { recursive: true, force: true });
  });

  const asOwner = <T>(task: () => T): T => actAs('owner', task);
  const change = (monitoring: object) => asOwner(() => server.core.settings.change({ monitoring }));
  const later = (minutes: number) => setSystemTime(new Date(Date.now() + minutes * 60_000));
  const entries = () => asOwner(() => inspections.list()).entries;
  function layer(number: number) {
    const heat = { nozzleTemp: '220', targetNozzleTemp: 220 };
    printer.status = { ...recorded, ...heat, layer: number, TotalLayer: 15 };
  }

  test('looks often at the first layers and less later, as the owner chose', async () => {
    change({ firstLayers: 2, firstMinutes: 2, laterMinutes: 10 });
    await inspections.look();
    await inspections.look();
    expect(asked).toMatchObject([{ photos: 2, key: KEY, about: 'It prints layer 1 of 15.' }]);
    later(1);
    await inspections.look();
    expect(asked).toHaveLength(1);
    later(1);
    layer(2);
    await inspections.look();
    expect(asked).toHaveLength(2);
    layer(3);
    later(9);
    await inspections.look();
    expect(asked).toHaveLength(2);
    later(1);
    await inspections.look();
    expect(asked).toHaveLength(3);
    expect(entries()[0]).toMatchObject({ answers: FINE, tokens: 900, photos: 2, problem: null });
  });

  test('does not look when it is off, nothing prints, or the nozzle still heats up', async () => {
    printer.status = { ...printer.status, nozzleTemp: '90' };
    await inspections.look();
    printer.status = { ...printer.status, state: 5, nozzleTemp: '220' };
    later(1);
    await inspections.look();
    change({ on: false });
    layer(1);
    later(1);
    await inspections.look();
    expect(asked).toEqual([]);
  });

  test('waits for the first layer while the printer heats up, levels and cleans', async () => {
    // What the KE reports then: hot, printing, and no layer yet.
    const preparing = { ...printer.status, printProgress: 0, layer: 0, TotalLayer: 0 };
    for (const more of [{}, { TotalLayer: 15 }, { TotalLayer: 15, printProgress: 2 }]) {
      printer.status = { ...preparing, ...more };
      await inspections.look();
      later(1);
    }
    expect(asked).toEqual([]);
    layer(1);
    await inspections.look();
    expect(asked).toHaveLength(1);
  });

  test('goes by the progress when a printer never tells its layer', async () => {
    printer.status = { ...printer.status, printProgress: 1, layer: 0, TotalLayer: 0 };
    await inspections.look();
    expect(asked).toMatchObject([{ about: '' }]);
  });

  test('keeps the checks of each print together', async () => {
    const print = (file: string) => {
      layer(1);
      printer.status = { ...printer.status, printFileName: `/usr/data/${file}` };
    };
    print('first-11111111.gcode');
    answers = [{ ...FINE, blob: 0.9 }, FINE, FINE, FINE];
    await inspections.look();
    // The last answer of the printer counts for a moment.
    later(1);
    print('second-22222222.gcode');
    answers = [new VisionError('TypeSafe is overloaded')];
    await inspections.look();
    expect(inspections.prints()).toMatchObject([
      { file: 'second-22222222.gcode', printer: 'Ender', checks: 1, found: 0, failed: 1 },
      { file: 'first-11111111.gcode', printer: 'Ender', checks: 4, found: 1, failed: 0 },
    ]);
    const { entries: some, more } = inspections.list({ file: 'first-11111111.gcode', limit: 3 });
    expect(some.map(({ file }) => file)).toEqual(Array(3).fill('first-11111111.gcode'));
    expect(more).toBe(true);
    expect(await server.call('get_checks', { file: 'other.gcode' })).toMatchObject({ entries: [] });
  });

  test('tells the owner once, only after a second look, and never touches the printer', async () => {
    const bad = { ...FINE, tangle: 0.95 };
    answers = [bad, FINE, { ...FINE, loose: 0.9 }, FINE];
    await inspections.look();
    expect(asked).toHaveLength(4);
    expect(news).toEqual([]);

    answers = [bad, bad];
    later(1);
    await inspections.look();
    expect(news).toEqual([expect.stringContaining('may have a problem')]);
    expect(entries()[0]).toMatchObject({ reported: true });
    answers = [bad, bad];
    later(1);
    await inspections.look();
    expect(news).toHaveLength(1);
    expect(printer.commands.filter(({ method }) => method === 'set')).toEqual([]);
  });

  test('pauses when the owner allows it and a later check agrees, once for each problem', async () => {
    const bad = { ...FINE, strand: 0.8 };
    const paused = () => printer.commands.filter(({ method }) => method === 'set');
    change({ pause: true, pauseFor: ['strand'] });
    answers = [bad, FINE, FINE, FINE];
    await inspections.look();
    expect(paused()).toEqual([]);

    // The print head was in the way in the second look.
    answers = [bad, { ...FINE, visible: 0.1 }, bad];
    later(1);
    await inspections.look();
    expect(paused().map(({ params }) => params)).toEqual([{ pause: 1 }]);
    expect(news).toEqual([expect.stringContaining('is paused')]);
    const reason = 'a strand that sticks up, in two checks';
    expect(server.core.guard.list()).toMatchObject([
      { forAgents: false, paused: { by: 'Seal', reason } },
    ]);
    expect(server.core.audit.list().entries[0]).toMatchObject({
      ...{ agent: 'Seal', action: 'guard-paused' },
    });
    // That gives agents nothing.
    expect((await server.call('list_printers', {}))[0].emergencyPause.on).toBe(false);

    // The owner looked at it and goes on.
    const [{ file } = { file: '' }] = server.core.guard.list();
    await asOwner(() => server.core.printers.control('Ender', 'resume', file));
    layer(1);
    later(2);
    await server.core.guard.look();
    expect(server.core.guard.list()).toEqual([]);
    const pause = server.call('emergency_pause', { printer: 'Ender', reason: 'x' });
    await expect(pause).rejects.toThrow('off for this print');
    answers = [bad, bad];
    await inspections.look();
    expect(paused()).toHaveLength(2);
  });

  test('pauses when the owner ticked the emergency pause for this print, and only this one', async () => {
    const paused = () => printer.commands.filter(({ method }) => method === 'set');
    const bad = { ...FINE, loose: 0.9 };
    answers = [bad, bad];
    await inspections.look();
    expect(paused()).toEqual([]);
    expect(news).toEqual([expect.stringContaining('may have a problem')]);

    // They heard about it, and allow the pause now.
    const file = entries()[0]?.file ?? '';
    await asOwner(() => server.core.guard.turnOn('Ender', file));
    // A single strand only sends a message, as chosen in the settings.
    const strand = { ...FINE, strand: 0.9 };
    answers = [strand, strand];
    later(1);
    await inspections.look();
    expect(paused()).toEqual([]);
    answers = [bad, bad];
    later(1);
    await inspections.look();
    expect(paused().map(({ params }) => params)).toEqual([{ pause: 1 }]);
    expect(server.core.guard.isOn('Ender', 'other.gcode')).toBe(false);

    // Resumed. The same problem does not pause it again.
    await asOwner(() => server.core.printers.control('Ender', 'resume', file));
    layer(1);
    answers = [bad, bad];
    later(2);
    await inspections.look();
    expect(paused()).toHaveLength(2);
  });

  test('pauses for parts that came loose, with the answers of a real failure', async () => {
    const paused = () => printer.commands.filter(({ method }) => method === 'set');
    change({ pause: true });
    // About the highest answers on good prints.
    const good = { ...FINE, loose: 0.67, tangle: 0.36, strand: 0.43, blob: 0.52 };
    answers = [good, good];
    await inspections.look();
    expect(paused()).toEqual([]);
    expect(asked).toHaveLength(1);

    answers = [
      { ...FINE, loose: 0.75, tangle: 0.6 },
      { ...FINE, loose: 0.74, tangle: 0.56 },
    ];
    later(1);
    await inspections.look();
    expect(paused().map(({ params }) => params)).toEqual([{ pause: 1 }]);
    expect(news).toEqual([expect.stringContaining('is paused')]);
  });

  test('only tells about a strand, but still pauses when a part comes off later', async () => {
    const paused = () => printer.commands.filter(({ method }) => method === 'set');
    change({ pause: true });
    const strand = { ...FINE, strand: 0.8 };
    answers = [strand, strand];
    await inspections.look();
    expect(paused()).toEqual([]);
    expect(news).toEqual([expect.stringContaining('may have a problem')]);

    const loose = { ...strand, loose: 0.9 };
    answers = [loose, loose];
    later(1);
    await inspections.look();
    expect(paused().map(({ params }) => params)).toEqual([{ pause: 1 }]);
    expect(news.at(-1)).toContain('is paused');
  });

  test('knows after a restart what the owner heard, but starts over with the next print', async () => {
    const bad = { ...FINE, tangle: 0.9 };
    answers = [bad, bad];
    await inspections.look();
    expect(news).toHaveLength(1);

    inspections = open();
    answers = [bad, bad];
    later(1);
    await inspections.look();
    expect(news).toHaveLength(1);

    // The same job once more.
    printer.status = { ...recorded, state: 2, deviceState: 0 };
    later(1);
    await inspections.look();
    layer(1);
    answers = [bad, bad];
    later(1);
    await inspections.look();
    expect(news).toHaveLength(2);
  });

  test('stops a print that the monitoring paused when nobody answers', async () => {
    const bad = { ...FINE, blob: 0.9 };
    change({ pause: true });
    answers = [bad, bad];
    await inspections.look();
    later(11);
    await server.core.guard.look();
    expect(printer.commands.at(-1)).toMatchObject({ params: { stop: 1 } });
    expect(news.at(-1)).toContain('is stopped');
  });

  test('says so when the printer is gone at the moment of the pause', async () => {
    const bad = { ...FINE, blob: 0.9 };
    change({ pause: true });
    let checks = 0;
    answers.shift = () => {
      if (++checks === 2) printer.stop();
      return bad;
    };
    await inspections.look();
    expect(news).toEqual([expect.stringMatching(/^Look at .* now$/)]);
    expect(server.core.guard.list()).toEqual([]);
  });

  describe('when the pause fails', () => {
    const bad = { ...FINE, blob: 0.9 };
    /** Fails so many times before the printer takes the command. */
    function failing(times: number) {
      const halt = spyOn(server.core.printers, 'halt');
      for (let i = 0; i < times; i++) halt.mockRejectedValueOnce(new PrinterError('No answer'));
      return halt;
    }
    /** One check that sees the problem, and one that agrees. */
    async function see() {
      answers = [bad, bad];
      await inspections.look();
      later(5);
    }

    test('tries again at the next check, and tells the owner once', async () => {
      change({ pause: true });
      const halt = failing(2);
      await see();
      await see();
      expect(halt).toHaveBeenCalledTimes(2);
      expect(news).toEqual([expect.stringMatching(/^Look at .* now$/)]);

      await see();
      expect(halt).toHaveBeenCalledTimes(3);
      expect(printer.commands.filter(({ method }) => method === 'set')).toHaveLength(1);
      expect(news.slice(1)).toEqual([expect.stringContaining('is paused')]);
    });

    test('tries again after a restart, without telling the owner again', async () => {
      change({ pause: true });
      const halt = failing(2);
      await see();
      inspections = open();
      await see();
      expect(halt).toHaveBeenCalledTimes(2);
      expect(news).toHaveLength(1);
    });

    test('does not try again without a second look that agrees', async () => {
      change({ pause: true });
      const halt = failing(1);
      await see();
      answers = [bad, FINE, FINE, FINE];
      await inspections.look();
      expect(halt).toHaveBeenCalledTimes(1);
    });

    test('leaves the print alone when it was paused after all and the owner resumed it', async () => {
      change({ pause: true });
      const halt = failing(1);
      await see();
      printer.status = { ...recorded, state: 5 };
      await inspections.look();
      layer(1);
      later(5);
      await see();
      expect(halt).toHaveBeenCalledTimes(1);
      expect(news).toHaveLength(1);
    });
  });

  test('looks again later when the print was not running at the moment of the pause', async () => {
    const bad = { ...FINE, blob: 0.9 };
    change({ pause: true });
    let checks = 0;
    answers.shift = () => {
      if (++checks === 2) printer.status = { ...recorded, state: 5 };
      return bad;
    };
    await inspections.look();
    expect([news, server.core.guard.list()]).toEqual([[], []]);
    layer(1);
    later(1);
    await inspections.look();
    expect(news).toEqual([expect.stringContaining('is paused')]);
  });

  test('says so when nobody looks any more', async () => {
    for (let i = 0; i < 4; i++) {
      answers = [new VisionError('TypeSafe does not know this API key')];
      await inspections.look();
      later(1);
    }
    expect(news).toEqual([expect.stringContaining('cannot check it')]);
    expect(entries()[0]?.problem).toBe('TypeSafe does not know this API key');
    printer.photo = undefined;
    const broken = await asOwner(() => inspections.lookNow('Ender'));
    expect(broken).toMatchObject({ photos: 0, answers: null, problem: expect.any(String) });
  });

  test('keeps the photos that were sent, and what the owner thinks', async () => {
    change({ photos: 3 });
    const { id } = await asOwner(() => inspections.lookNow('Ender'));
    expect(await readdir(join(dir, 'photos', id))).toHaveLength(3);
    expect(await asOwner(() => inspections.photoFile(id, '2'))).toEndWith('2.jpg');
    for (const [entry, name] of [
      [id, '3'],
      [id, '00'],
      [id, '-1'],
      [id, '1.0'],
      [id, '100'],
      [id, '../0'],
      ['../photos', '0'],
    ] as const) {
      await expect(asOwner(() => inspections.photoFile(entry, name))).rejects.toThrow('gone');
    }
  });

  test('takes nine pictures and sends the three sharpest', async () => {
    change({ photos: 3 });
    const [sharp, blurred] = [stripes(0), stripes(6)];
    const pictures = [blurred, sharp, blurred, blurred, sharp, blurred, blurred, sharp, blurred];
    let taken = 0;
    server.core.printers.photo = async () => pictures[taken++] ?? blurred;
    const { id } = await asOwner(() => inspections.lookNow('Ender'));
    expect(taken).toBe(9);
    const sent = await Promise.all(
      ['0', '1', '2'].map(async (name) =>
        Bun.file(await asOwner(() => inspections.photoFile(id, name))).bytes(),
      ),
    );
    const best = await preparePhoto(sharp, areaBelow(30));
    expect(sent.map((one) => Bun.deepEquals(one, best))).toEqual([true, true, true]);
  });

  test('the owner chooses how many photos a check sends, and two are usual', async () => {
    let taken = 0;
    server.core.printers.photo = async () => {
      taken++;
      return photo();
    };
    const look = async () => {
      taken = 0;
      const { photos } = await asOwner(() => inspections.lookNow('Ender'));
      return [taken, photos, asked.at(-1)?.photos];
    };
    expect(await look()).toEqual([9, 2, 2]);
    // Settings from before there was a choice.
    const stored = { on: true, key: KEY } as Monitoring;
    server.core.db.update(settings).set({ value: stored }).run();
    expect(await look()).toEqual([9, 2, 2]);
    change({ photos: 1 });
    expect(await look()).toEqual([9, 1, 1]);
    change({ photos: 5 });
    expect(await look()).toEqual([15, 5, 5]);
    expect(server.core.audit.list().entries[0]?.subject).toBe(
      'Print monitoring on, photos for each check: 5',
    );
  });

  test('counts missed problems and false alarms apart, from what the owner sees', async () => {
    const bad = { ...FINE, blob: 0.9 };
    const rate = async (
      answer: typeof FINE | Error,
      trouble: 'yes' | 'harmless' | 'no' | 'unclear',
    ) => {
      answers = [answer];
      const { id } = await asOwner(() => inspections.lookNow('Ender'));
      expect(asOwner(() => inspections.rate(id, trouble)).trouble).toBe(trouble);
    };
    await rate(bad, 'yes');
    await rate(FINE, 'yes');
    await rate(bad, 'no');
    await rate(FINE, 'no');
    await rate(FINE, 'no');
    await rate({ ...FINE, strand: 0.9 }, 'harmless');
    await rate(FINE, 'unclear');
    // Without an answer there is nothing to count.
    await rate(new VisionError('overloaded'), 'yes');
    const { score } = asOwner(() => inspections.list({ limit: 1 }));
    expect(score).toEqual({ problems: 2, noticed: 1, fine: 4, falseAlarms: 2 });
  });

  test('asks again about the same photos without changing the check', async () => {
    const { id } = await asOwner(() => inspections.lookNow('Ender'));
    const before = entries();
    answers = [{ ...FINE, strand: 0.9 }];
    const again = await asOwner(() => inspections.askAgain(id));
    expect(again.answers).toMatchObject({ strand: 0.9 });
    expect(asked.map(({ photos }) => photos)).toEqual([2, 2]);
    expect(entries()).toEqual(before);
    answers = [new VisionError('TypeSafe is overloaded')];
    await expect(asOwner(() => inspections.askAgain(id))).rejects.toThrow('overloaded');
    await expect(inspections.askAgain(id)).rejects.toThrow('Only the owner');
  });

  test('agents read the checks and their photos, but nothing else', async () => {
    asOwner(() => server.core.settings.change({ developer: true }));
    const { id } = await asOwner(() => server.core.inspections.lookNow('Ender'));
    const listed = await server.call('get_checks', { printer: 'Ender' });
    expect(listed).toMatchObject({
      sure: { loose: 0.7, tangle: 0.5 },
      entries: [{ id, answers: FINE, raw: null }],
    });
    expect((await server.call('get_checks', { printer: 'Other' })).entries).toEqual([]);
    const { content } = await server.client.callTool({ name: 'get_checks', arguments: { id } });
    const kinds = (content as { type: string }[]).map(({ type }) => type);
    expect(kinds).toEqual(['text', 'image', 'image']);
    expect(JSON.stringify([listed, content])).not.toContain(KEY);
    await expect(server.call('get_checks', { id: '../x' })).rejects.toThrow('gone');
  }, 20_000);

  test('the key stays on the server', async () => {
    const shown = change({ laterMinutes: 6 });
    expect(shown.monitoring).toEqual({
      ...{ on: true, pause: false, hasKey: true, photos: 2 },
      pauseFor: ['loose', 'tangle', 'blob'],
      ...{ firstLayers: 3, firstMinutes: 1, laterMinutes: 6 },
    });
    expect(JSON.stringify(server.core.audit.list())).not.toContain(KEY);
    expect(change({ key: '' }).monitoring).toMatchObject({ on: false, hasKey: false });
    expect(() => change({ on: true })).toThrow('API key');
  });
});

describe('TypeSafe', () => {
  const reply = {
    model: 'jev-1.16.0',
    answers: Object.fromEntries(
      Object.keys(QUESTIONS).map((name) => [name, { type: 'noul', noul: 0.5 }]),
    ),
    usage: { input_tokens: 4_000, output_tokens: 9 },
  };
  const ask = (response: () => Response, seen: RequestInit[] = []) =>
    judge([photo(), photo()], 'It prints.', KEY, false, async (_, init) => {
      seen.push(init);
      return response();
    });

  test('sends every photo once and reads the answers', async () => {
    const seen: RequestInit[] = [];
    const judged = await ask(() => Response.json(reply), seen);
    expect(judged).toMatchObject({ model: 'jev-1.16.0', tokens: 8_000 });
    expect(judged.raw).toEqual({ photos: [reply, reply] });
    expect(seen).toHaveLength(2);
    expect(judged.answers.loose).toBe(0.5);
    expect(new Headers(seen[0]?.headers).get('TypeSafe-Danger-Zone-Images')).toBe('true');
    const { assets, state, questions } = JSON.parse(String(seen[0]?.body));
    // An overview and two close-ups of one photo, and every name leads to its own picture.
    const names = state.photos.flatMap((views: object) => Object.values(views));
    expect(names).toHaveLength(3);
    expect(names.sort()).toEqual(Object.keys(assets).sort());
    expect(Object.keys(questions)).toEqual(Object.keys(QUESTIONS));
    // Only a strand that matters is a yes. Some other questions say enough on their own.
    expect(questions.strand.criteria).toEqual({
      true: expect.stringContaining('clearly higher'),
      false: expect.stringContaining('fine strings'),
    });
    // A part that lies diagonally on the plate is not loose.
    expect(questions.loose.criteria).toEqual({
      true: expect.stringContaining('a gap or a shadow'),
      false: expect.stringContaining('at any angle'),
    });
    expect(questions.blob).not.toHaveProperty('criteria');
  });

  test('one photo is enough for a loose part or a tangle, but not for a strand or a lump', async () => {
    const judged = async (...values: number[]) => {
      let next = 0;
      const { answers } = await judge(
        values.map(() => photo()),
        '',
        KEY,
        false,
        async () => {
          const noul = values[next++];
          const each = Object.keys(QUESTIONS).map((name) => [name, { noul }]);
          return Response.json({ ...reply, answers: Object.fromEntries(each) });
        },
      );
      return [answers.loose, answers.tangle, answers.visible, answers.strand, answers.blob];
    };
    expect(await judged(0.2, 0.9, 0.3)).toEqual([0.9, 0.9, 0.9, 0.3, 0.3]);
    expect(await judged(0.8, 0.1, 0.9)).toEqual([0.9, 0.9, 0.9, 0.8, 0.8]);
    // A single photo decides about everything.
    expect(await judged(0.8)).toEqual([0.8, 0.8, 0.8, 0.8, 0.8]);
    expect(await judged(0.3, 0.9)).toEqual([0.9, 0.9, 0.9, 0.3, 0.3]);
    expect(await judged(0.1, 0.9, 0.2, 0.8, 0.3)).toEqual([0.9, 0.9, 0.9, 0.8, 0.8]);
  });

  test('explains a failure without the key', async () => {
    const detail = { message: `Key ${KEY} may not send images` };
    for (const [response, words] of [
      [() => Response.json({ detail }, { status: 400 }), 'Key … may not send images'],
      [() => Response.json({ detail: 'no' }, { status: 401 }), 'does not know this API key'],
      [() => new Response('oops', { status: 502 }), 'HTTP 502'],
      [() => Response.json({ ...reply, answers: {} }), 'does not understand'],
      [
        () => {
          throw new Error(`Unable to connect with ${KEY}`);
        },
        'cannot be reached',
      ],
    ] as const) {
      const error = await ask(response).then(
        () => undefined,
        (reason: Error) => reason,
      );
      expect(error).toBeInstanceOf(VisionError);
      expect(error?.message).toContain(words);
      expect(error?.message).not.toContain(KEY);
    }
  });
});

test('a smeared picture is less sharp, and the room above does not count', async () => {
  const [sharp, soft] = await Promise.all([
    sharpness(stripes(0), areaBelow(30)),
    sharpness(stripes(8), areaBelow(30)),
  ]);
  expect(sharp).toBeGreaterThan(soft * 3);
  // White above and black below, and the edge lies in the part that is cut off.
  expect(await sharpness(photo(), areaBelow(60))).toBeLessThan(5);
});

test('only the chosen part of a photo is left, and the model takes every shape', async () => {
  const size = async (picture: Uint8Array) => {
    const { width, height } = await new Bun.Image(picture).metadata();
    return [width, height] as const;
  };
  expect(await size(await preparePhoto(photo(), areaBelow(30)))).toEqual([640, 336]);
  const corner = { x: 75, y: 0, width: 25, height: 20 };
  expect(await size(await preparePhoto(photo(), corner))).toEqual([160, 96]);

  // Every quarter has a shade of its own, so a wrong one would show.
  const [width, height] = [640, 480];
  const data = Buffer.alloc(width * height * 4, 255);
  for (let i = 0; i < width * height; i++) {
    const [right, low] = [i % width >= width / 2, i >= (width * height) / 2];
    data.fill(40 + (right ? 60 : 0) + (low ? 120 : 0), i * 4, i * 4 + 3);
  }
  const quarters = new Uint8Array(encode({ data, width, height }, 95).data);
  for (const [x, y, shade] of [
    ...[[0, 0, 40] as const, [50, 0, 100] as const],
    ...[[0, 50, 160] as const, [50, 50, 220] as const],
  ]) {
    const part = decode(await preparePhoto(quarters, { x, y, width: 50, height: 50 }));
    expect([part.width, part.height]).toEqual([320, 240]);
    for (const at of [0, 319, 239 * 320, 240 * 320 - 1]) {
      expect(Math.abs((part.data[at * 4] ?? 0) - shade)).toBeLessThan(12);
    }
  }

  // It refuses pictures that are too low or too narrow.
  const narrow = { x: 40, y: 0, width: 20, height: 100 };
  const low = { x: 0, y: 40, width: 100, height: 20 };
  for (const [width, height, area] of [
    [1920, 1080, areaBelow(30)],
    [1600, 400, areaBelow(60)],
    [640, 480, areaBelow(0)],
    [640, 480, narrow],
    [1080, 1920, narrow],
    [1920, 1080, low],
  ] as const) {
    const views = await viewsOf(await preparePhoto(photo(width, height), area));
    for (const view of Object.values(views)) {
      const sides = await size(view);
      expect(Math.min(...sides)).toBeGreaterThanOrEqual(280);
      expect(Math.max(...sides)).toBeLessThanOrEqual(1568);
    }
  }
});
