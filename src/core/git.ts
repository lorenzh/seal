import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

export type Commit = { revision: string; date: string; reason: string };

const LOCKS = ['index.lock', 'HEAD.lock', 'refs/heads/main.lock'];

/** The Git repository in the data volume that records every profile change. */
export class GitRepository {
  constructor(readonly path: string) {}

  /** Creates the repository if needed and commits files that were changed by hand. */
  async open(): Promise<void> {
    await mkdir(this.path, { recursive: true });
    // Left when the server was cut off in the middle of a commit. Git would refuse every change.
    for (const lock of LOCKS) await rm(join(this.path, '.git', lock), { force: true });
    if (!(await Bun.file(join(this.path, '.git/HEAD')).exists())) {
      await this.run(['init', '--quiet', '--initial-branch=main']);
      await this.commit('Start profile history', ['--allow-empty']);
    }
    await this.run(['add', '--all']);
    if (await this.run(['status', '--porcelain'])) {
      await this.commit('Import profiles changed outside the server');
    }
  }

  head(): Promise<string> {
    return this.run(['rev-parse', 'HEAD']);
  }

  /** The last commit that changed a file. Empty for a file without history. */
  lastChange(file: string): Promise<string> {
    return this.run(['log', '-1', '--format=%H', '--', file]);
  }

  /** Every commit that changed a file, the newest first. */
  async history(file: string): Promise<Commit[]> {
    const log = await this.run(['log', '--format=%H%x1f%cI%x1f%s', '--', file]);
    return log.split('\n').flatMap((line) => {
      const [revision, date, subject] = line.split('\x1f');
      return revision && date ? [{ revision, date, reason: subject ?? '' }] : [];
    });
  }

  async commitFile(file: string, message: string): Promise<string> {
    try {
      await this.run(['add', '--', file]);
      await this.commit(message, ['--', file]);
    } catch (error) {
      await this.run(['reset', '--quiet']);
      throw error;
    }
    return this.head();
  }

  /** Writes all files of a commit to a directory. */
  async export(commit: string, targetDir: string): Promise<void> {
    const archive = join(targetDir, '.export.tar');
    await this.run(['archive', '--format=tar', `--output=${archive}`, commit]);
    await run(['tar', '-xf', archive, '-C', targetDir]);
    await rm(archive);
  }

  private commit(message: string, args: string[] = []): Promise<string> {
    return this.run(['commit', '--quiet', '--file=-', ...args], message);
  }

  private run(args: string[], input = ''): Promise<string> {
    const config = [
      'user.name=seal',
      'user.email=seal@localhost',
      // The volume may belong to another user than the one in the container.
      'safe.directory=*',
      'core.quotePath=false',
    ];
    return run(
      ['git', '-C', this.path, ...config.flatMap((entry) => ['-c', entry]), ...args],
      input,
    );
  }
}

async function run(command: string[], input = ''): Promise<string> {
  const process = Bun.spawn(command, {
    // Profile names may contain characters that Git would read as a pattern.
    env: { ...Bun.env, GIT_LITERAL_PATHSPECS: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
    stdin: new Blob([input]),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr] = await Promise.all([
    process.stdout.text(),
    process.stderr.text(),
    process.exited,
  ]);
  if (process.exitCode !== 0) throw new Error(`${command.join(' ')} failed: ${stderr.trim()}`);
  return stdout.trim();
}
