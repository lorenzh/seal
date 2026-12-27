# Slicing

## Slice one STL

Build the image once with `bun run build`. Then, with the STL in the current folder:

```bash
mkdir -p data
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD/data:/data" -v "$PWD:/models:ro" \
  slicer-server slice \
  --model /models/part.stl \
  --printer "Creality Ender-3 V3 KE 0.4 nozzle" \
  --process "0.20mm Standard @Creality Ender3V3KE" \
  --filament "CR-PETG @Ender-3 V3 KE-all" \
  --plate "High Temp Plate"
```

The G-code lands in `data/gcode/part.gcode` and replaces an older one of the same name. The command
prints temperatures, layer height, print time, filament use, the Orca version and the model hash as
JSON. On failure it exits with 1 and prints Orca's reason.

`--plate` is one of `Cool Plate`, `Engineering Plate`, `High Temp Plate` or `Textured PEI Plate`. Use
the one selected in desktop Orca.

## Profiles

A profile name is either a system profile that ships with Orca, or a user profile in the data volume:

```text
data/profiles/machine/<name>.json
data/profiles/process/<name>.json
data/profiles/filament/<name>.json
```

Copy these from `user/default/` in the desktop's OrcaSlicer configuration folder. Only Creality
profiles and Orca's filament library are loaded. Add another vendor in `src/orca/data-dir.ts`.

## What Orca's CLI needs

These cost time to find out and are easy to break:

- It resolves inherited values only for files inside `<datadir>/user/default/<kind>/`. The same file
  from another folder fails with "Preset was not found in the loaded bundle".
- It ignores a user profile that has no `version` or shares its name with a system profile.
- It assumes `Cool Plate`, whatever the desktop has selected.
- It turns the model by 90 degrees on bed slingers unless `--align-to-y-axis=0` is set.
- It slices for a plate the filament does not support and leaves the bed cold. The core refuses this.
- It does not check that a filament fits the printer.

## Upgrading Orca

`test/fixtures/bracket.desktop.json` holds the result of desktop Orca for `bracket.stl`. The tests
compare the container with it, including a hash of the whole toolpath.

1. Change `ORCA_VERSION` and `ORCA_SHA256` in the `Dockerfile`. The checksum is on the GitHub release.
2. Slice `bracket.stl` in desktop Orca of the same version, with the profiles named in `source`, and
   export the G-code.
3. Compare it with G-code from the old version and explain every difference.
4. Update the fixture from the desktop G-code. Never copy the container's own result into it.
   `toolpathSha256` in `test/toolpath.ts` computes the hash.
5. Run `bun run test:orca`.
