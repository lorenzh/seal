/**
 * Writes an index of Orca's system profiles, read from the profile sources of its repository.
 * Runs while the image is built: `bun scripts/index-profiles.ts <resources/profiles> <output>`.
 *
 * Orca ships these profiles in a binary cache and its CLI can neither list them nor tell which
 * printers a filament is made for.
 */

import { join } from 'node:path';
import { Glob } from 'bun';
import { PROFILE_KINDS, type ProfileKind, VENDORS } from '../src/orca/data-dir.ts';
import type { SystemProfile, SystemProfileIndex } from '../src/orca/system-profiles.ts';

type Source = {
  type: string;
  name: string;
  inherits?: string;
  instantiation?: string;
  renamed_from?: string;
  compatible_printers?: string[];
  compatible_printers_condition?: string;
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

for (const vendor of VENDORS) {
  for await (const file of new Glob('**/*.json').scan(join(sourceDir, vendor))) {
    const source: Source = await Bun.file(join(sourceDir, vendor, file)).json();
    if (!isKind(source.type)) continue;
    sources.set(key(vendor, source.type, source.name), source);
    for (const setting of Object.keys(source)) settings[source.type].add(setting);
  }
}

const profiles: SystemProfile[] = [];
for (const [id, source] of sources) {
  if (source.instantiation !== 'true' || !isKind(source.type)) continue;
  if (source.compatible_printers_condition) {
    throw new Error(`${source.name} has a printer condition, which the server cannot check`);
  }
  profiles.push({
    kind: source.type,
    name: source.name,
    formerNames: (source.renamed_from ?? '').split(';').filter(Boolean),
    compatiblePrinters: compatiblePrinters(id.split('\n')[0] ?? '', source),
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

/** The nearest list up the inheritance chain. An empty list means every printer. */
function compatiblePrinters(vendor: string, profile: Source): string[] {
  let current: Source | undefined = profile;
  while (current) {
    if (current.compatible_printers) return current.compatible_printers;
    const parent: string | undefined = current.inherits;
    if (!parent) return [];
    // A vendor's profile inherits from its own vendor first, then from the shared library.
    current = [vendor, 'OrcaFilamentLibrary']
      .map((from) => sources.get(key(from, profile.type, parent)))
      .find(Boolean);
    if (!current) throw new Error(`${profile.name} inherits from ${parent}, which does not exist`);
  }
  return [];
}

function isKind(type: string): type is ProfileKind {
  return (PROFILE_KINDS as readonly string[]).includes(type);
}
