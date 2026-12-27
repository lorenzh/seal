# slicer-server

One OrcaSlicer for every computer at home. The server runs in a single container, keeps all
printer, process and filament profiles in one place. Coding agents use it over MCP, people in the browser.

**Status:** milestone 5 of [the plan](docs/plan.md). Upload an STL, slice it, look at its layers, manage
profiles and spools, calibrate a filament, and print, over MCP or in the web interface. Printing is tested against a simulated printer only, not yet on a real one.

- Agents (Claude Code, Codex) do everything through MCP, people in the web interface.
- Profiles change only through the server. Every change is a Git commit in the data volume.
- Both use the same core, so the same rules apply.

## Run it

```bash
mkdir -p data
docker compose up -d --build
```

This listens on this computer only. To open it to the home network, create a `.env` file with the
address of this computer and start it again:

```bash
SLICER_BIND=0.0.0.0
SLICER_URL=http://192.0.2.10:8765
```

There is no login: everyone in the home network can then upload models, change profiles and print. The server
refuses requests that use another host name than the one in `SLICER_URL`, and requests from websites.

## Web interface

Open the address in `SLICER_URL`. It is made for the phone first and works on larger screens too: add
an STL, choose a spool and a layer height, slice, look at the layers, print. Light and dark follow the
sun. "Print…" opens the question that an agent would ask you in the chat.

## Connect an agent

```bash
claude mcp add --scope user --transport http slicer http://192.0.2.10:8765/mcp
codex mcp add slicer --url http://192.0.2.10:8765/mcp
```

The agent uploads models with `curl`, so it needs permission to run that. Codex also needs network
access in its sandbox.

## Add a printer

Only the Ender-3 V3 KE with its stock firmware works so far. Give it a fixed address in the router and
list it in `data/printers.json`. Changes work without a restart.

```json
[
  {
    "name": "Ender",
    "host": "192.0.2.20",
    "profile": "Creality Ender-3 V3 KE 0.4 nozzle",
    "plate": "Textured PEI Plate"
  }
]
```

`plate` is the build plate that is on the printer now. Slicing uses it by default, and a job for another
plate does not print. Change it here or on the printer page when you change the plate.

## Print

`start_print` takes two calls. The first one checks the job and returns a question for you. Only the
second one, with the code from the first, starts the printer. The code works once, for 30 minutes and for
that print only. The server cannot tell whether a person or the agent said yes, so do not allow
`start_print` permanently in the agent.

It refuses when the printer is busy or reports an error, when the job is for another printer, plate or
filament profile, and when the spool does not hold enough. It subtracts the filament once the printer
reports the print. A print that fails later still counts as fully used: correct the spool with
`save_spool`. See [printing](docs/printing.md) for how it talks to the printer.

## Calibrate a filament

Open one of your filament profiles in the web interface and choose "Calibrate". It leads through three
test prints: temperature, pressure advance and flow. Print each one, add a photo, and choose the best
part. You can also ask an agent to look at the photo: its suggestion appears on the page. Only you save
the value to the profile. See [calibration](docs/calibration.md).

## Data

Everything lives in `data/`. Back up this folder.

| Path | Holds |
| --- | --- |
| `data/profiles/` | User profiles as a Git repository. `git log` shows every change and its reason |
| `data/models/` | Uploaded STL files |
| `data/jobs/` | One folder per job, with its record and G-code |
| `data/printers.json` | Printers and their addresses. You write this file, the server only changes `plate` |
| `data/calibrations/` | One folder per calibration, with its record and photos |
| `data/spools.json` | Spools with their remaining weight and prints |

To bring profiles from desktop Orca, copy the JSON files from `user/default/` in its configuration
folder to `machine/`, `process/` and `filament/` in `data/profiles/`, then restart the server. It
commits them. Nothing deletes old models and jobs yet.
