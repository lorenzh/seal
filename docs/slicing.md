# Slicing

How the server uses OrcaSlicer. See the [README](../README.md) for how to run it.

## Profiles

A profile is either a system profile that ships with Orca, or a user profile in `data/profiles/`. All vendors
that Orca ships are there. For one run Orca reads only those that the job needs and its filament library, because
reading all of them takes much longer.

- **Reading.** `get_profile` returns what Orca itself exports for the profile, limited to the settings
  that Orca's own profiles of that kind use, plus those the profile sets.
- **Saving.** Orca reads the changed profile before it is committed. A value that does not come back as
  it went in is refused.
- **Slicing.** A job records the profile commit when it is created, and slices with the files of that
  commit even if a profile changes or is deleted while it waits.
- **Broken files.** A profile that Seal cannot read, or whose parent Orca no longer ships, stays in the list with its
  problem. Nothing offers it for slicing, and it does not hide the others.
- **Listing.** Orca ships its system profiles in a binary file. `scripts/index-profiles.ts` reads
  their names, vendors, printers and build spaces from Orca's repository while the image is built. Prusa describes
  its printers with conditions, which the script evaluates. It fails on a condition it does not know.

## More than one model on a plate

A job for one model as it is passes the uploaded file to Orca untouched, so its toolpath stays the same as on
the desktop. For everything else the job has `objects`: the model, how many copies, a rotation and a scale.
`src/core/plate-objects.ts` writes the turned model with its lowest point on the plate, and Orca gets one file
name for every piece and arranges them. Rotations are degrees around fixed axes, first x, then y, then z.
The viewer in the web interface turns models in the same order.

## Settings for one job

A job can differ from its process profile without a new profile: `settings`, `speed` and `pauses` in its request
(`src/core/job-settings.ts`).

- `settings` go through the same check as a saved profile, so Orca has to understand every value.
- `speed` is a percentage. It scales walls, infill, top surfaces, gap fill and support. The first layer,
  bridges, overhangs and travel keep their speed. A speed in `settings` wins. The filament still limits the
  flow, so more than 100 % often changes little.
- `pauses` are heights. `src/core/pauses.ts` writes the pause command of the printer profile
  (`machine_pause_gcode`) into the finished G-code, right before the first layer above the height. The result
  lists the heights that are really printed by then. Orca's own G-code for layer changes is no way to do that:
  support has layers of its own in between and would pause twice.
- Orca writes other comments for Bambu Lab printers, like `; CHANGE_LAYER` for `;LAYER_CHANGE`. The pauses and the
  preview know both.
- A pause above the last layer or a print one part after another is refused.

## What Orca's CLI needs

These cost time to find out and are easy to break:

- It resolves inherited values only for files inside `<datadir>/user/default/<kind>/`. The same file
  from another folder fails with "Preset was not found in the loaded bundle".
- It ignores a user profile that has no `version` or shares its name with a system profile.
- It assumes `Cool Plate`, whatever the desktop has selected.
- It turns the model by 90 degrees on bed slingers unless `--align-to-y-axis=0` is set.
- It arranges several model files by itself. What does not fit goes on a second plate, with exit code 0. The
  server refuses that. A piece that is too large for the bed fails.
- It slices for a plate the filament does not support and leaves the bed cold. The core refuses this.
- It does not check that a filament fits the printer. The core checks it.
- It accepts `post_process`, but does not run those scripts.
- It reads `21O` as 21, `abc` as 0, and drops unknown settings, all with exit code 0.

## Upgrading Orca

`test/fixtures/bracket.desktop.json` holds the result of desktop Orca for `bracket.stl`. The tests
compare the container with it, including a hash of the whole toolpath.

1. Change `ORCA_VERSION`, `ORCA_SHA256` and `ORCA_COMMIT` in the `Dockerfile`. The checksum is on the
   GitHub release, the commit is the one its tag points to.
2. Slice `bracket.stl` in desktop Orca of the same version, with the profiles named in `source`, and
   export the G-code.
3. Compare it with G-code from the old version and explain every difference.
4. Update the fixture from the desktop G-code. Never copy the container's own result into it.
   `toolpathSha256` in `test/toolpath.ts` computes the hash.
5. Run `bun run test:orca`.
