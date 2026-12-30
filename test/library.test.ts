import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { exists, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { actAs } from '../src/core/actor.ts';
import type { LibraryFile } from '../src/core/library.ts';
import { jobs } from '../src/db/schema.ts';
import { connect } from './client.ts';

const INDEX = { profiles: [], settings: { machine: [], process: [], filament: [] } };
const ID = '01a2b935-ce53-7357-8795-74b305ab5891';

let dir: string;
let server: Awaited<ReturnType<typeof connect>>;
const data = (...path: string[]) => join(dir, 'data', ...path);
const open = () => connect(join(dir, 'orca'), data());
const asOwner = <T>(task: () => T) => actAs('owner', task);
const add = async (name: string, folder = '', body = 'content') => {
  const query = new URLSearchParams({ name, folder });
  const response = await server.request(`/api/files?${query}`, { method: 'POST', body });
  return { status: response.status, body: (await response.json()) as LibraryFile };
};
const jobOf = (id: string, modelId: string, more: object = {}) => ({
  ...{ id, status: 'failed' as const, createdAt: '2026-12-01T10:00:00.000Z', error: 'x' },
  ...{ profileCommit: 'abc', modelName: 'a.stl', ...more },
  request: { modelId, printer: 'KE', process: 'S', filament: 'PLA', plate: 'Cool Plate' as const },
});

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'library-test-'));
  await Bun.write(join(dir, 'orca/system-profiles.json'), JSON.stringify(INDEX));
  server = await open();
});
afterEach(() => rm(dir, { recursive: true, force: true }));

test('an agent sorts files into projects and folders', async () => {
  const lamp = await server.call('save_folder', { name: ' Lamp ' });
  const feet = await server.call('save_folder', { name: 'Feet', parentId: lamp.id });
  expect(feet.path).toBe('Lamp / Feet');
  const { command } = await server.call('get_upload_command', {
    ...{ name: 'foot 10.stl', folderId: feet.id },
  });
  const url = new URL(/'(.+)'$/.exec(command)?.[1] ?? '');
  const uploaded = await server.anonymous(`${url.pathname}${url.search}`, {
    ...{ method: 'POST', body: 'solid x' },
  });
  expect(await uploaded.json()).toMatchObject({ kind: 'model', folderId: feet.id, bytes: 7 });
  const loose = (await add('Foot 2.stl')).body;
  const guide = await server.call('write_document', {
    ...{ name: 'Guide.md', text: '# Glue it', folderId: lamp.id },
  });

  const places = async (choice: Record<string, unknown> = {}) =>
    (await server.call('list_files', choice)).files.map(
      (file: { name: string; folder: string | null }) => [file.name, file.folder],
    );
  expect(await places()).toEqual([
    ['Foot 2.stl', null],
    ['foot 10.stl', 'Lamp / Feet'],
    ['Guide.md', 'Lamp'],
  ]);
  expect(await places({ folderId: lamp.id })).toEqual([['Guide.md', 'Lamp']]);

  await server.call('move_files', { ids: [loose.id, guide.id], folderId: feet.id });
  await server.call('rename_file', { id: loose.id, name: 'Left foot' });
  await server.call('save_folder', { id: feet.id, parentId: null, name: 'Stands' });
  expect(await places({ search: 'foot' })).toEqual([
    ['foot 10.stl', 'Stands'],
    ['Left foot.stl', 'Stands'],
  ]);
  const log = server.core.audit
    .list()
    .entries.map(({ agent, action, subject }) => [...[agent, action, subject]]);
  expect(log.slice(0, 4)).toEqual([
    ['Tester', 'folder-changed', 'Lamp / Feet to Stands'],
    ['Tester', 'file-renamed', 'Foot 2.stl to Left foot.stl'],
    ['Tester', 'file-moved', 'Guide.md to Lamp / Feet'],
    ['Tester', 'file-moved', 'Foot 2.stl to Lamp / Feet'],
  ]);
});

test('refuses what would break the order, and changes nothing then', async () => {
  const lamp = await server.call('save_folder', { name: 'Lamp' });
  const feet = await server.call('save_folder', { name: 'Feet', parentId: lamp.id });
  const file = (await add('a.stl')).body;
  const refused: [string, object, string][] = [
    ['save_folder', { name: 'lamp' }, 'already'],
    ['save_folder', { name: 'a/b' }, 'slash'],
    ['save_folder', { name: '  ' }, 'name'],
    ['save_folder', { name: 'x', parentId: 'nowhere' }, 'no folder'],
    ['save_folder', { id: lamp.id, parentId: lamp.id }, 'itself'],
    ['save_folder', { id: lamp.id, parentId: feet.id }, 'itself'],
    ['move_files', { ids: [file.id, 'unknown'], folderId: lamp.id }, 'no file'],
    ['move_files', { ids: [file.id], folderId: 'nowhere' }, 'no folder'],
    ['get_upload_command', { name: 'a.stl', folderId: 'nowhere' }, 'no folder'],
    ['write_document', { name: 'a.pdf', text: 'x' }, '.md'],
  ];
  const before = server.core.library.list();
  for (const [tool, args, reason] of refused) {
    await expect(server.call(tool, { ...args })).rejects.toThrow(reason);
  }
  expect((await add('page.html')).status).toBe(400);
  expect((await add('a.stl', 'nowhere')).status).toBe(400);
  expect((await add('empty.md', '', '')).status).toBe(400);
  expect(server.core.library.list()).toEqual(before);
  expect(await readdir(data('models'))).toEqual([file.id]);
  // The same name is free in another place.
  await server.call('save_folder', { name: 'Lamp', parentId: lamp.id });
});

test('hands out a document, but never as a page of this server', async () => {
  const { body: file } = await add('How to.md', '', '# Hi <script>alert(1)</script>');
  const read = await server.call('get_file', { id: file.id });
  expect(read).toMatchObject({ name: 'How to.md', text: '# Hi <script>alert(1)</script>' });
  const { pathname, search } = new URL(read.downloadUrl);
  const response = await server.anonymous(`${pathname}${search}`);
  expect(await response.text()).toStartWith('# Hi');
  expect(response.headers.get('Content-Disposition')).toStartWith('attachment');
  expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(response.headers.get('Content-Security-Policy')).toContain('sandbox');

  const { body: pdf } = await add('plan.pdf');
  expect(await server.call('get_file', { id: pdf.id })).not.toHaveProperty('text');
});

test('an agent corrects a document, and nothing else changes', async () => {
  const lamp = await server.call('save_folder', { name: 'Lamp' });
  const [guide, other] = [(await add('guide.md', lamp.id)).body, (await add('other.md')).body];
  const plan = (await add('plan.pdf')).body;
  const before = await server.call('get_file', { id: other.id });

  const text = '# Glue it\n\nTwice.';
  const changed = await server.call('write_document', { id: guide.id, text });
  expect(changed).toMatchObject({ name: 'guide.md', folderId: lamp.id, bytes: text.length });
  expect(await server.call('get_file', { id: guide.id })).toMatchObject({
    text,
    bytes: text.length,
  });
  expect((await server.call('get_file', { id: other.id })).text).toBe(before.text);
  expect(server.core.library.list().files).toHaveLength(3);
  expect(server.core.audit.list().entries[0]).toMatchObject({
    ...{ action: 'file-changed', subject: 'guide.md', agent: expect.any(String) },
  });

  for (const [args, reason] of [
    [{ id: plan.id, text }, 'Markdown'],
    [{ id: 'unknown', text }, 'no file'],
    [{ id: guide.id, name: 'new.md', text }, 'only the text'],
    [{ text }, '.md'],
  ] as const) {
    await expect(server.call('write_document', args)).rejects.toThrow(reason);
  }
});

test('the owner deletes a project with all that is in it, and nothing else', async () => {
  const lamp = await server.call('save_folder', { name: 'Lamp' });
  const feet = await server.call('save_folder', { name: 'Feet', parentId: lamp.id });
  const other = await server.call('save_folder', { name: 'Other' });
  const [printed, unused, guide, kept] = [
    (await add('printed.stl', feet.id)).body,
    (await add('unused.stl', feet.id)).body,
    (await add('guide.md', lamp.id)).body,
    (await add('kept.md', other.id)).body,
  ];
  server.core.db.insert(jobs).values(jobOf(ID, printed.id)).run();
  for (const path of [`/files/${unused.id}`, `/folders/${lamp.id}`]) {
    expect((await server.api('DELETE', path)).status).toBe(403);
  }
  expect(server.core.library.list().files).toHaveLength(4);

  await asOwner(() => server.core.cleanup.removeFolder(lamp.id));
  const { folders, files } = server.core.library.list();
  expect([folders.map(({ name }) => name), files.map(({ name }) => name)]).toEqual([
    ['Other'],
    ['kept.md'],
  ]);
  expect(await exists(data('models', unused.id))).toBe(false);
  expect(await exists(data('documents', guide.id))).toBe(false);
  expect(await exists(data('documents', kept.id))).toBe(true);
  // The job still shows its part, until it goes too.
  expect(await exists(data('models', printed.id))).toBe(true);
  await asOwner(() => server.core.cleanup.removeJob(ID));
  expect(await exists(data('models', printed.id))).toBe(false);
});

test('takes over the models from before the library once, without those of calibrations', async () => {
  const [old, tower] = [crypto.randomUUID(), crypto.randomUUID()];
  await Bun.write(data('models', old, 'old.stl'), 'solid');
  await Bun.write(data('models', tower, 'tower.stl'), 'solid');
  const setup = { filament: {}, process: {} } as never;
  server.core.db
    .insert(jobs)
    .values(jobOf(ID, tower, { setup }))
    .run();
  // As before the update.
  new Database(data('seal.db')).run('PRAGMA user_version = 0');

  server = await open();
  expect(server.core.library.list().files).toMatchObject([
    { id: old, name: 'old.stl', kind: 'model', folderId: null, bytes: 5 },
  ]);
  server.core.db
    .insert(jobs)
    .values(jobOf(ID.replace('1', '2'), old))
    .run();
  await asOwner(() => server.core.cleanup.removeFile(old));
  server = await open();
  expect(server.core.library.list().files).toEqual([]);
  expect(await exists(data('models', old))).toBe(true);
});
