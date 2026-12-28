import { Agents } from './auth/agents.ts';
import { authSecret } from './auth/auth.ts';
import { Owner } from './auth/owner.ts';
import { Audit } from './core/audit.ts';
import { RequestError } from './core/request-error.ts';
import { openDatabase } from './db/database.ts';

// Manages who may use the server, for whoever can run commands in its container.
const USAGE = `bun src/access-cli.ts key add <name>                create a key for an agent
bun src/access-cli.ts key list                      list the agents
bun src/access-cli.ts key remove <name>             refuse an agent from now on
bun src/access-cli.ts password                      choose a new password, and forget the second factor,
                                                    passkeys and open browsers`;

const dataDir = Bun.env.SLICER_DATA ?? 'data';
const db = await openDatabase(dataDir);
const audit = new Audit(db);
const agents = new Agents(db, audit);
const [area, action, name = ''] = Bun.argv.slice(2);

try {
  if (area === 'key' && action === 'add') console.log(agents.addKey(name));
  else if (area === 'key' && action === 'list') {
    for (const agent of agents.list()) {
      console.log(`${agent.addedAt}  ${agent.name}`);
    }
  } else if (area === 'key' && action === 'remove') {
    const agent = agents.list().find((entry) => entry.name === name);
    if (!agent) throw new RequestError(`There is no agent named "${name}"`);
    agents.remove(agent.id);
  } else if (area === 'password') {
    const owner = new Owner(db, audit, await authSecret(dataDir), async () => true);
    const password = askHidden('New password: ');
    if (process.stdin.isTTY && askHidden('Again: ') !== password) {
      throw new RequestError('These are two different passwords. Nothing was changed');
    }
    await owner.choosePassword(password);
    console.log('Saved. Sign in with it now.');
  } else {
    console.error(USAGE);
    process.exitCode = 1;
  }
} catch (error) {
  if (!(error instanceof RequestError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}

/** Asks without showing what is typed. */
function askHidden(question: string): string {
  const echo = (mode: string) =>
    process.stdin.isTTY && Bun.spawnSync(['stty', mode], { stdin: 'inherit' });
  echo('-echo');
  try {
    return prompt(question) ?? '';
  } finally {
    echo('echo');
    if (process.stdin.isTTY) console.log();
  }
}
