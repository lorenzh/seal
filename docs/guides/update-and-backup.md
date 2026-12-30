# Update and back up

Everything that belongs to you is in the folder `data/`.

## Back up

Stop Seal and copy the folder:

```bash
docker compose stop
cp -a data ~/seal-backup
docker compose up -d
```

The copy has your login and the passwords of your printers in it, so keep it at home. For a backup in another place, see
[Backup without secrets](../backup.md).

## Update

Make a backup first. A print that already runs goes on without Seal, but wait until it's done if you use the emergency pause.

```bash
git pull
docker compose up -d --build
```

Without Docker:

```bash
git pull
bun run setup
```

Then start Seal again. The setup asks for a new AppImage if the version of OrcaSlicer changed.
