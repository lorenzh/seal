# Backup

The easiest backup is a copy of the whole folder `data/`, made while the server is stopped. It holds the login
and the passwords of the printers, so keep it at home.

A backup in another place, like a private Git repository, should hold no secrets. For that take these:

| What | How |
| --- | --- |
| Projects, files, spools, calibrations, printers, cameras and settings | `docker compose exec -T seal bun src/backup-cli.ts export > database.json` |
| The files of the library | The folders `data/models/` and `data/documents/` |
| Profiles with their history | The Git repository `data/profiles/` |

`database.json` has the addresses and serial numbers of the printers, but no password of a
printer, no API key, and no address of a camera, because it can contain a password.
The login, agents, devices, the activity, jobs with their G-code, checks and all photos stay out of it too.
`src/db/backup.ts` decides. So a restored calibration has no job. It stays until someone deletes its filament profile.

[Without Docker](without-docker.md) the commands here are `bun src/backup-cli.ts export` and the like. Start and stop the
server the way you do it there.

## Restore

Use the version of Seal that wrote the backup, or a newer one. Start with an empty `data/`, in the folder of
Seal, with the backup in `$BACKUP`:

```bash
docker compose stop
git clone <profiles repository> data/profiles
docker compose run --rm -T --entrypoint bun seal src/backup-cli.ts restore < "$BACKUP/database.json"
cp -r "$BACKUP/models" "$BACKUP/documents" data/
docker compose up -d
docker compose exec seal bun src/access-cli.ts password
```

Copy the models after the restore, not before: a server without a library takes every model that it finds as a new one.
It refuses to restore into a server that has something already.

Then open Seal and enter what is missing: the passwords of printers that need one, the addresses
of the cameras, and the API key of the print
monitoring, which is off until then. Agents and devices have to connect again.
