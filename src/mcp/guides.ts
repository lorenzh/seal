import { join } from 'node:path';
import { loadSkills } from '@modelcontextprotocol/server/ext/skills/node';

const DIR = join(import.meta.dir, 'skills');

/** Longer instructions, one folder each. Clients that know MCP skills load them on their own. */
export const skills = await loadSkills(DIR, { strict: true });

/** The same texts for the tool `read_guide`, because not every client knows skills. */
export const GUIDES = skills.entries.map(({ frontmatter }) => frontmatter.name);

export async function readGuide(name: string): Promise<string> {
  const text = await Bun.file(join(DIR, name, 'SKILL.md')).text();
  return text.replace(/^---\n.*?\n---\n+/s, '');
}
