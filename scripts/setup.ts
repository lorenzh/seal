import { chmod, copyFile, mkdir, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

// Prepares this folder to run without Docker, with the OrcaSlicer that the user downloaded. It does what the
// Dockerfile does for the image: `bun run setup <OrcaSlicer.AppImage>`.
const ROOT = resolve(import.meta.dir, '..');
const HOME = join(ROOT, '.orca');
/** Complete before it takes the place of the old one, so that a failed setup changes nothing. */
const NEW = join(ROOT, '.orca.new');
const WEB = join(ROOT, 'web/dist/web/browser');

/** What the user can do about it. No stack needed. */
class SetupError extends Error {}

const dockerfile = await Bun.file(join(ROOT, 'Dockerfile')).text();
/** The Dockerfile is the one place that pins Orca. */
const pinned = (name: string) => {
  const value = new RegExp(`^ARG ${name}=(\\S+)$`, 'm').exec(dockerfile)?.[1];
  if (!value) throw new Error(`The Dockerfile has no ${name}`);
  return value;
};
const [VERSION, COMMIT] = [pinned('ORCA_VERSION'), pinned('ORCA_COMMIT')];
const DOWNLOAD = `https://github.com/OrcaSlicer/OrcaSlicer/releases/tag/v${VERSION}`;

try {
  await setUp(parseArgs({ args: Bun.argv.slice(2), allowPositionals: true }).positionals[0]);
} catch (error) {
  await rm(NEW, { recursive: true, force: true });
  if (!(error instanceof SetupError)) throw error;
  console.error(`\n${error.message}`);
  process.exitCode = 1;
}

async function setUp(appImage: string | undefined): Promise<void> {
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    throw new SetupError(
      'Without Docker, Seal runs only on Linux with an x86-64 processor so far.',
    );
  }
  if (!Bun.which('git'))
    throw new SetupError('Seal keeps your profiles in Git. Install git first.');
  const installed = Bun.file(join(HOME, 'version'));
  const upToDate = (await installed.exists()) && (await installed.text()).trim() === VERSION;
  if (appImage) await prepareOrca(resolve(appImage));
  else if (!upToDate) {
    throw new SetupError(
      `Download the AppImage of OrcaSlicer ${VERSION} from\n${DOWNLOAD}\nand give me the file:\nbun run setup ~/Downloads/OrcaSlicer_….AppImage`,
    );
  }

  step('Installing what the server needs');
  await run(['bun', 'install', '--frozen-lockfile'], ROOT);
  step('Building the web interface');
  await run(['bun', 'install', '--frozen-lockfile'], join(ROOT, 'web'));
  await run(['bun', '--bun', 'run', 'build'], join(ROOT, 'web'), { NG_CLI_ANALYTICS: 'false' });
  await run(['bun', 'scripts/compress-web.ts', WEB], ROOT);
  console.log('\nReady. Start it with: bun start');
}

async function prepareOrca(appImage: string): Promise<void> {
  if (!(await Bun.file(appImage).exists())) throw new SetupError(`There is no file ${appImage}`);
  await rm(NEW, { recursive: true, force: true });
  await mkdir(NEW);

  step('Unpacking OrcaSlicer');
  // A copy, because a download is not executable and belongs to the user.
  const copy = join(NEW, 'orca.AppImage');
  await copyFile(appImage, copy);
  await chmod(copy, 0o755);
  await run([copy, '--appimage-extract'], NEW).catch(() => {
    throw new SetupError(`${appImage} is not an AppImage for this computer.`);
  });
  await rm(copy);
  const orca = join(NEW, 'squashfs-root');

  const help = Bun.spawnSync([join(orca, 'AppRun'), '--help'], { env: { ...Bun.env, HOME: NEW } });
  const version = /^OrcaSlicer-(\S+?):/m.exec(help.stdout.toString())?.[1];
  if (!version) {
    const output = help.stderr.toString().trim() || help.stdout.toString().trim();
    throw new SetupError(
      `OrcaSlicer does not start here:\n${output}\n\nWhen a library is missing, see "Libraries" in docs/without-docker.md.`,
    );
  }
  if (version !== VERSION) {
    throw new SetupError(
      `This is OrcaSlicer ${version}. Seal is made for ${VERSION}, get it from\n${DOWNLOAD}`,
    );
  }

  step('Reading the profiles of OrcaSlicer from its repository');
  const source = join(NEW, 'source');
  const clone = ['clone', '--quiet', '--depth', '1', '--filter=blob:none', '--sparse'];
  const repository = 'https://github.com/OrcaSlicer/OrcaSlicer.git';
  const quiet = ['-c', 'advice.detachedHead=false'];
  await run(['git', ...quiet, ...clone, '--branch', `v${VERSION}`, repository, source], NEW);
  const head = Bun.spawnSync(['git', '-C', source, 'rev-parse', 'HEAD']).stdout.toString().trim();
  if (head !== COMMIT)
    throw new SetupError(`v${VERSION} of OrcaSlicer is not the known one: ${head}`);
  const wanted = '/resources/profiles/**/*.json';
  await run(['git', '-C', source, 'sparse-checkout', 'set', '--no-cone', wanted], NEW);
  const index = join(orca, 'system-profiles.json');
  await run(['bun', 'scripts/index-profiles.ts', join(source, 'resources/profiles'), index], ROOT);

  step('Preparing the calibration prints');
  const models = join(orca, 'calibration');
  await run(['bun', 'scripts/export-calibration-models.ts', orca, models], ROOT);

  await Bun.write(join(orca, 'version'), VERSION);
  await rm(HOME, { recursive: true, force: true });
  await rename(orca, HOME);
  await rm(NEW, { recursive: true, force: true });
}

function step(text: string): void {
  console.log(`\n${text} …`);
}

/** Shows the output only when something went wrong. */
async function run(
  command: string[],
  cwd: string,
  env: Record<string, string> = {},
): Promise<void> {
  const [program = '', ...args] = command;
  const child = Bun.spawn([program === 'bun' ? process.execPath : program, ...args], {
    ...{ cwd, env: { ...Bun.env, ...env } },
    ...{ stdout: 'pipe', stderr: 'pipe' },
  });
  const output = await Promise.all([child.stdout.text(), child.stderr.text()]);
  if ((await child.exited) !== 0) {
    throw new SetupError(`This failed: ${command.join(' ')}\n${output.join('\n').trim()}`);
  }
}
