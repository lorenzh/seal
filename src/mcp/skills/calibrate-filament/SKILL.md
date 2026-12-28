---
name: calibrate-filament
description:
  Guides the user through calibrating a filament on their 3D printer with test prints for temperature,
  pressure advance and flow. Use when they want to calibrate, tune or set up a filament, or when prints show
  strings, bulging corners, gaps or rough tops.
---

# Calibrate a filament

You lead, the user prints and takes photos. Go one step at a time, say what comes next, and keep it short.
Values belong to the filament profile, so every spool with this profile gets them. Colors of the same
product usually share one profile.

## Before the first test

1. `list_spools` and `list_printers`: find the filament profile, the printer and its machine profile. Ask
   when more than one spool fits, and which one is loaded.
2. The filament needs a user profile. When it uses a profile that comes with Orca, create one that inherits
   it with `save_profile`.
3. `list_calibrations` with the filament shows what is done. Continue there instead of starting over.

## The order

| Test               | Finds              | Ask for this photo                                                                    |
| ------------------ | ------------------ | ------------------------------------------------------------------------------------- |
| `temperature`      | Nozzle temperature | The whole tower from the front, with the numbers readable                             |
| `pressure_advance` | Pressure advance   | One corner straight from the front, sharp from the bottom edge to the top edge        |
| `flow`             | Flow ratio         | All pads from above, with light from the side, and close-ups of the best two or three |

Keep this order. Each test is sliced with the values found before, so do not slice the next one before the
last value is saved. When a value changed after a test was sliced, slice that test again.

## Each test

1. `start_calibration`, then `get_job` until it is done. Tell the user the print time.
2. Ask whether the plate is empty and the right spool is loaded. Then call `start_print` and give the user
   the link. They confirm the print there. Do not ask for a print while another one is running.
3. When the print is done, ask for the photo from the table. The user can add it on the calibration page or
   send it to you.
4. A photo sent to you belongs into the calibration as well: convert it to JPEG without location data, below
   8 MB, and upload it with the command from `get_upload_command`. A calibration holds 6 photos.
5. Read the value as described in the guide `read-calibration-photos`. Ask what the user sees and feels too:
   they have the print in their hand.
6. `suggest_calibration` with the value and what you saw. Then `accept_calibration` and tell the user the
   value, the old value and why. Ask first when the photo or the user leaves real doubt.
7. Offer the next test.

## When something goes wrong

- The print came off the plate, or the nozzle clogged: do not read a value from it. Solve that first and
  print the test again.
- The best value is at the end of the scale: the right one may be outside. Say so. For temperature, compare
  the range in the profile with the one on the spool. For flow, save the value and print the test again from
  there.
- Every sample looks bad: calibration will not fix that. Think of wet filament, a worn nozzle or a loose
  belt.
