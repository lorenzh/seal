# Calibration

How the guided calibration finds values for a filament profile. See the [README](../README.md) for how
to use it.

## The three tests

| Test | Print | Changes in the profile |
| --- | --- | --- |
| Temperature | Orca's tower, one block per 5 °C, hottest at the bottom | Nozzle temperature |
| Pressure advance | Orca's hollow tower, the value grows with the height | Pressure advance |
| Flow | Eleven pads from -0.05 to +0.05 | Flow ratio |

The order matters: a test is sliced with what the ones before it found. The page asks to slice a test
again when the profile got a new value in the meantime. Only user profiles can be calibrated.

## From print to value

1. The server slices the test as an ordinary job. It prints like any other, with the same question.
2. The user adds photos, or an agent sends them to `POST /api/calibrations/<id>/photos`. The browser shrinks them and sends JPEG, which also drops the place and the
   camera data.
3. An agent can read them with `get_calibration` and call `suggest_calibration` with a reason. A new or
   removed photo clears the suggestion, because it no longer belongs to what the page shows.
4. The user saves a value on the page, or the agent saves its suggestion with `accept_calibration`. The
   commit names the test, the value and the reason. An agent cannot save a value without a suggestion.

## How agents guide it

`src/mcp/skills/` holds the guides: `calibrate-filament` for the steps with the user and
`read-calibration-photos` for reading a value from the photos. Clients that know MCP skills, like Claude Code
from 2.1.331, load them on their own. Every other agent gets the same text from the tool `read_guide`. The
short version for the web interface is `HOW_TO_READ` in `src/core/calibration-tests.ts`: keep both in line.

## How Orca slices them

`src/core/calibration-tests.ts` plans every test. The models come from Orca's repository when the image is
built, see `scripts/export-calibration-models.ts`.

- With several printers the owner chooses on which one to test. The value then belongs to that printer's filament
  profile.
- The pressure advance test needs Klipper, because the G-code sets the value the way Klipper wants it.
- Temperature and pressure advance change with the height through `layer_change_gcode`. The G-code is
  never edited afterwards.
- Every flow pad needs its own flow ratio. That works with `--load-assemble-list` and `print_params` for
  each part. Orca refuses this list together with `--arrange` or with models on the command line, so the
  positions are fixed.
