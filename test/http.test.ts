import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SkillsClient } from '@modelcontextprotocol/client/ext/skills';
import { actAs } from '../src/core/actor.ts';
import { AGENT_TOOL_NAMES, isDeleting } from '../src/core/agent-tools.ts';
import { jobs } from '../src/db/schema.ts';
import type { SystemProfileIndex } from '../src/orca/system-profiles.ts';
import { connect } from './client.ts';

// These need no Orca, only an index of system profiles.
const INDEX: SystemProfileIndex = {
  profiles: [
    { vendor: 'V', kind: 'machine', name: 'KE', formerNames: [], compatiblePrinters: [] },
    { vendor: 'V', kind: 'process', name: 'Standard', formerNames: [], compatiblePrinters: ['KE'] },
    { vendor: 'V', kind: 'filament', name: 'PLA', formerNames: [], compatiblePrinters: [] },
  ],
  settings: { machine: [], process: [], filament: [] },
};
const REQUEST = { printer: 'KE', process: 'Standard', filament: 'PLA', plate: 'High Temp Plate' };

let dir: string;
let server: Awaited<ReturnType<typeof connect>>;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'http-test-'));
  await Bun.write(join(dir, 'orca/system-profiles.json'), JSON.stringify(INDEX));
  server = await connect(join(dir, 'orca'), join(dir, 'data'));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const names = async () => (await server.client.listTools()).tools.map((tool) => tool.name);
const choose = (tools: Parameters<typeof server.core.settings.change>[0]['tools']) =>
  actAs('owner', () => server.core.settings.change({ tools }));

test('offers all tools, but those that delete only when the owner turned them on', async () => {
  const deleting = AGENT_TOOL_NAMES.filter(isDeleting);
  expect(deleting).toHaveLength(6);
  const all = AGENT_TOOL_NAMES.toSorted();
  expect((await names()).sort()).toEqual(all.filter((name) => !isDeleting(name)));
  choose(Object.fromEntries(deleting.map((name) => [name, true])));
  expect((await names()).sort()).toEqual(all);
  choose(Object.fromEntries(deleting.map((name) => [name, false])));
});

test('agents have only the tools that the owner left on', async () => {
  const change = (tools: object) => server.api('PATCH', '/settings', { tools });
  // An agent cannot give itself a tool, and there is no tool for that.
  expect((await change({ slice: false })).status).toBe(403);
  const { audit } = server.core;
  const all = await names();

  choose({ list_spools: false, emergency_pause: false });
  const left = await names();
  expect(left).toHaveLength(all.length - 2);
  expect(left).not.toContain('list_spools');
  await expect(server.call('list_spools', {})).rejects.toThrow('disabled');
  expect(await server.call('list_printers', {})).toEqual([]);
  // Every request builds its own server, so a new connection hears it too.
  const { result } = await (
    await server.request('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        ...{ jsonrpc: '2.0', id: 1, method: 'initialize' },
        params: {
          ...{ protocolVersion: '2025-06-18', capabilities: {} },
          clientInfo: { name: 'test', version: '1' },
        },
      }),
    })
  )
    .text()
    .then((text) => JSON.parse(text.replace(/^[^{]*/, '')));
  expect(result.instructions).toContain('under MCP: emergency_pause, list_spools.');
  expect(result.instructions).toContain('You do not have these tools: delete_job, delete_file,');
  expect(actAs('owner', () => audit.list()).entries[0]?.subject).toBe(
    'Tools for agents off: emergency_pause, list_spools',
  );

  choose({ list_spools: true, emergency_pause: true });
  expect(await names()).toEqual(all);
  expect(await server.call('list_spools', {})).toEqual([]);
});

test('offers the guides as skills and as a tool', async () => {
  const client = new SkillsClient(server.client);
  const { skills } = await client.list();
  expect(skills.map((skill) => skill.frontmatter.name).sort()).toEqual([
    'add-spool',
    'calibrate-filament',
    'print-model',
    'read-calibration-photos',
    'watch-print',
  ]);
  const tools = (await server.client.listTools()).tools.map((tool) => tool.name);
  for (const skill of skills) {
    const { body = '' } = await client.read(skill);
    const { name } = skill.frontmatter;
    const { content } = await server.client.callTool({
      name: 'read_guide',
      arguments: { guide: name },
    });
    expect(content).toEqual([{ type: 'text', text: body.trimStart() }]);
    // A renamed tool must not leave a guide behind that sends agents to nowhere.
    const named = body.matchAll(
      /`((?:accept|control|delete|emergency|get|list|move|read|rename|save|slice|start|suggest|write)_\w+)`/g,
    );
    for (const [, tool = ''] of named) expect(tools).toContain(tool);
  }
});

test('refuses other hosts and websites on every route', async () => {
  for (const path of ['/mcp', '/api/files?name=a.stl']) {
    const init = { method: 'POST', body: 'x' };
    const host = await server.request(path, { ...init, headers: { Host: 'evil.example' } });
    const origin = await server.request(path, {
      ...init,
      headers: { Origin: 'http://evil.example' },
    });
    expect([host.status, origin.status]).toEqual([403, 403]);
  }
  expect(await readdir(join(dir, 'data')).catch(() => [])).not.toContain('models');
});

test('refuses uploads that are not a named, non-empty STL', async () => {
  const upload = (name: string, body: string) =>
    server.request(`/api/files?name=${encodeURIComponent(name)}`, { method: 'POST', body });
  expect((await upload('part.3mf', 'x')).status).toBe(400);
  expect((await upload('.stl', 'x')).status).toBe(400);
  expect((await upload('part.stl', '')).status).toBe(400);
  expect(await readdir(join(dir, 'data/models'))).toEqual([]);

  const saved = await upload('../../etc/a;b.stl', 'x');
  expect(await saved.json()).toMatchObject({ name: 'a_b.stl' });
});

test('refuses to slice what does not exist', async () => {
  const { id: modelId } = await server.upload();
  const run = (changes: object) => server.call('slice', { ...REQUEST, modelId, ...changes });
  await expect(run({ modelId: '../profiles' })).rejects.toThrow('no model');
  await expect(run({ filament: 'ABS' })).rejects.toThrow('no filament profile "ABS"');
  await expect(run({ filament: '../PLA' })).rejects.toThrow('not a valid profile name');
  await expect(run({ plate: 'Glass' })).rejects.toThrow('plate');
  expect(await readdir(join(dir, 'data/jobs'))).toEqual([]);
});

test('has no job or G-code for an unknown id', async () => {
  const id = Bun.randomUUIDv7();
  await expect(server.call('get_job', { id })).rejects.toThrow('no job');
  await expect(server.call('get_job', { id: '..' })).rejects.toThrow('no job');
  expect((await server.request(`/jobs/${id}/gcode`)).status).toBe(400);
});

test('marks jobs as failed that a restart cut off', async () => {
  const id = Bun.randomUUIDv7();
  const request = { modelId: 'm', ...REQUEST, plate: 'High Temp Plate' as const };
  const createdAt = new Date().toISOString();
  server.core.db
    .insert(jobs)
    .values({ id, status: 'running', createdAt, modelName: 'a.stl', request, profileCommit: 'abc' })
    .run();
  const restarted = await connect(join(dir, 'orca'), join(dir, 'data'));
  expect(await restarted.call('get_job', { id })).toMatchObject({
    status: 'failed',
    error: 'The server stopped before this job was finished',
  });
});
