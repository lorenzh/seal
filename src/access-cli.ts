import { join } from 'node:path';
import { Access } from './core/access.ts';
import { RequestError } from './core/request-error.ts';

// Manages who may use the server, for whoever can run commands in its container.
const USAGE = `bun src/access-cli.ts token add <name>     create a token for an agent
bun src/access-cli.ts token list           list the tokens
bun src/access-cli.ts token remove <name>  refuse a token from now on
bun src/access-cli.ts reset                forget the password, second factor and passkeys`;

const access = new Access(join(Bun.env.SLICER_DATA ?? 'data', 'access.json'));
const [area, action, name = ''] = Bun.argv.slice(2);

try {
  if (area === 'token' && action === 'add') console.log(await access.addToken(name));
  else if (area === 'token' && action === 'list') {
    for (const token of (await access.security()).tokens)
      console.log(`${token.addedAt}  ${token.name}`);
  } else if (area === 'token' && action === 'remove') await access.removeToken(name);
  else if (area === 'reset') {
    await access.reset();
    console.log('Restart the server. Its log shows the code to choose a new password.');
  } else {
    console.error(USAGE);
    process.exitCode = 1;
  }
} catch (error) {
  if (!(error instanceof RequestError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
