/**
 * Writes an index of Orca's system profiles, read from the profile sources of its repository.
 * Runs while the image is built: `bun scripts/index-profiles.ts <resources/profiles> <output>`.
 *
 * Orca ships these profiles in a binary cache and its CLI can neither list them nor tell which
 * printers a filament is made for.
 */

import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Glob } from 'bun';
import { PROFILE_KINDS, type ProfileKind, SHARED_VENDOR } from '../src/orca/data-dir.ts';
import {
  buildSpace,
  type SystemProfile,
  type SystemProfileIndex,
} from '../src/orca/system-profiles.ts';
import { printerCondition } from './printer-condition.ts';

type Source = {
  type: string;
  name: string;
  inherits?: string;
  instantiation?: string;
  renamed_from?: string;
  compatible_printers?: string[];
  compatible_printers_condition?: string;
  [setting: string]: unknown;
};

const [sourceDir, outputFile] = Bun.argv.slice(2);
if (!sourceDir || !outputFile) throw new Error('Usage: index-profiles.ts <profiles> <output>');

const sources = new Map<string, Source>();
const key = (vendor: string, kind: string, name: string) => `${vendor}\n${kind}\n${name}`;
const settings = {
  machine: new Set<string>(),
  process: new Set<string>(),
  filament: new Set<string>(),
};

const vendors = (await readdir(sourceDir, { withFileTypes: true })).filter((entry) =>
  entry.isDirectory(),
);
for (const { name: vendor } of vendors) {
  for await (const file of new Glob('**/*.json').scan(join(sourceDir, vendor))) {
    // Some files begin with a byte order mark.
    const text = (await Bun.file(join(sourceDir, vendor, file)).text()).replace(/^\uFEFF/, '');
    const source: Source = JSON.parse(text);
    if (!isKind(source.type)) continue;
    sources.set(key(vendor, source.type, source.name), source);
    for (const setting of Object.keys(source)) settings[source.type].add(setting);
  }
}

const used = [...sources].flatMap(([id, source]) =>
  source.instantiation === 'true' && isKind(source.type)
    ? [{ vendor: id.split('\n')[0] ?? '', kind: source.type, source }]
    : [],
);
const machines = used.filter(({ kind }) => kind === 'machine');
const profiles: SystemProfile[] = [];
const seen = new Set<string>();
for (const { vendor, kind, source } of used) {
  const { name } = source;
  // The server finds a profile by its kind and name alone.
  if (seen.has(`${kind}\n${name}`)) throw new Error(`Two vendors have the ${kind} profile ${name}`);
  seen.add(`${kind}\n${name}`);
  const compatiblePrinters = findPrinters(vendor, source);
  // Orca has a few profiles for printers that it does not know.
  if (!compatiblePrinters) continue;
  profiles.push({
    ...{ kind, name, vendor, compatiblePrinters },
    formerNames: (source.renamed_from ?? '').split(';').filter(Boolean),
    ...(kind === 'machine' && {
      space: buildSpace(
        inherited(vendor, source, 'printable_area'),
        inherited(vendor, source, 'printable_height'),
      ),
    }),
  });
}
if (profiles.length === 0) throw new Error(`No profiles in ${sourceDir}`);
profiles.sort((a, b) => a.name.localeCompare(b.name));

const index: SystemProfileIndex = {
  profiles,
  settings: {
    machine: [...settings.machine],
    process: [...settings.process],
    filament: [...settings.filament],
  },
};
await Bun.write(outputFile, JSON.stringify(index));
console.log(`Indexed ${profiles.length} system profiles`);

/** The printers a profile is made for. An empty list means every one, undefined means none. */
function findPrinters(vendor: string, profile: Source): string[] | undefined {
  const names = inherited(vendor, profile, 'compatible_printers') as string[] | undefined;
  if (names?.length) return names;
  const condition = inherited(vendor, profile, 'compatible_printers_condition');
  if (!condition && vendor === SHARED_VENDOR) return [];
  // Without a word about printers, a profile is for those of its own vendor.
  const fits = condition ? printerCondition(String(condition)) : () => true;
  const fitting = machines.filter(
    (machine) =>
      machine.vendor === vendor &&
      fits((setting) => inherited(machine.vendor, machine.source, setting)),
  );
  return fitting.length ? fitting.map(({ source }) => source.name) : undefined;
}

/** The value of a setting from the profile itself or the nearest one up that has it. */
function inherited(vendor: string, profile: Source, setting: string): unknown {
  let current: Source | undefined = profile;
  while (current) {
    if (current[setting] !== undefined) return current[setting];
    const parent: string | undefined = current.inherits;
    if (!parent) return undefined;
    // A vendor's profile inherits from its own vendor first, then from the shared library.
    current = [vendor, SHARED_VENDOR]
      .map((from) => sources.get(key(from, profile.type, parent)))
      .find(Boolean);
    if (!current) throw new Error(`${profile.name} inherits from ${parent}, which does not exist`);
  }
  return undefined;
}

function isKind(type: string): type is ProfileKind {
  return (PROFILE_KINDS as readonly string[]).includes(type);
}
