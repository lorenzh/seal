import { RequestError } from './core/request-error.ts';
import { exportBackup, restoreBackup } from './db/backup.ts';
import { openDatabase } from './db/database.ts';

// Writes what a backup may hold, and reads it into a new server. See docs/backup.md.
const USAGE = `bun src/backup-cli.ts export > database.json     write the backup
bun src/backup-cli.ts restore < database.json    read it into a new, empty server`;

const [action] = Bun.argv.slice(2);
try {
  if (action !== 'export' && action !== 'restore') throw new RequestError(USAGE);
  const db = await openDatabase(Bun.env.SLICER_DATA ?? 'data');
  if (action === 'export') console.log(JSON.stringify(exportBackup(db), null, 2));
  else {
    const content = await Bun.stdin.json().catch(() => {
      throw new RequestError('This is not JSON. Give it the file database.json of a backup');
    });
    console.log('Restored', restoreBackup(db, content));
  }
} catch (error) {
  if (!(error instanceof RequestError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
