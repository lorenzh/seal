# Spools and profiles

A spool is the real one on your shelf. Its filament profile says how to print it: temperature, flow and more. Several spools can
share one profile.

## Correct a spool

Open it on the Spools page and change the value. Seal saves it at once. Do that after a failed print, because Seal
counts every print as fully used.

If a spool doesn't hold enough for a print, the print doesn't start.

## Change a profile

The profiles of OrcaSlicer stay as they are. When you change one, you get your own that's based on it.

1. Open Profiles and choose Filament, Process or Printer.
2. Open a profile and change the value. "Change another setting" finds the others.
3. Give your profile a name, if it's a new one.
4. Write down why you changed it, then save.

<p>
<img src="../../site/shots/guides/profile-desktop.webp" alt="A filament profile with a nozzle temperature of 215 °C and the reason for the change" width="640">
<img src="../../site/shots/guides/profile-phone.webp" alt="The profile on a phone" width="195">
</p>

Under "History" you see every change with its reason. Your agent can change profiles too, and it has to give a reason as well:

> The first layer of my white PLA doesn't stick. Print it 5 °C hotter and save that in its profile.

For a single print you don't need a profile. [Change only that print](change-one-print.md) instead.

## Bring your profiles from OrcaSlicer

1. Find `user/default/` in the configuration folder of OrcaSlicer.
2. Copy the JSON files from `machine/`, `process/` and `filament/` into the same folders in `data/profiles/`.
3. Restart Seal, for example with `docker compose restart`.
