import { join } from 'node:path';
import { SystemProfiles } from '../orca/system-profiles.ts';
import { GitRepository } from './git.ts';
import { Jobs } from './jobs.ts';
import { Models } from './models.ts';
import { Profiles } from './profiles.ts';

/** Everything the server can do. MCP and HTTP only translate requests into calls to this. */
export type Core = { models: Models; profiles: Profiles; jobs: Jobs };

export async function openCore(orcaHome: string, dataDir: string): Promise<Core> {
  const system = await SystemProfiles.load(join(orcaHome, 'system-profiles.json'));
  const repository = new GitRepository(join(dataDir, 'profiles'));
  await repository.open();

  const models = new Models(join(dataDir, 'models'));
  const profiles = new Profiles(orcaHome, repository, system);
  const jobs = new Jobs(join(dataDir, 'jobs'), orcaHome, models, profiles, repository);
  await jobs.open();
  return { models, profiles, jobs };
}
