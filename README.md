# slicer-server

One OrcaSlicer for every computer at home. The server runs in a single container, keeps all
printer, process and filament profiles in one place. Coding agents use it over MCP, people in the browser.

**Status:** milestone 5 of [the plan](docs/plan.md). Upload an STL, slice it, look at its layers, manage
profiles and spools, calibrate a filament, and print, over MCP or in the web interface.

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

Then open the address and choose a password. This works once, for the first visitor. As soon as there is a
user, a printer or a profile of your own, nobody can register any more. On such a server choose the password
with this command:

```bash
docker compose exec slicer-server bun src/access-cli.ts password
```

Without a login nobody sees or changes anything. The server also refuses requests that use a host name
which is not in `SLICER_URL`, and requests from other websites. "Account" in the web interface adds
passkeys and an authenticator app. To reach the server from outside, put a proxy with HTTPS in front of
it, see [login and access from outside](docs/login.md).

## Web interface

Open the address in `SLICER_URL`. It is made for the phone first and works on larger screens too: add
an STL, choose a spool and a layer height, slice, look at the layers, print. Light and dark follow the
sun. "Print…" opens the question that an agent would ask you in the chat.

On its HTTPS address you can install slicer as an app and turn on notifications, both on the Account page. An
iPhone needs the app first: tap Share, then "Add to Home Screen".

## Connect an agent

On an HTTPS address or `localhost`, give the agent the address. It opens a page that asks you:

```bash
claude mcp add --scope user --transport http slicer https://slicer.example.org/mcp
codex mcp add slicer --url https://slicer.example.org/mcp
```

At home without HTTPS, and for scripts, the agent needs a key. Create it on the Account page or here:

```bash
docker compose exec slicer-server bun src/access-cli.ts key add claude
```

It is shown once. Give it to the agent as `SLICER_KEY`:

```bash
claude mcp add --scope user --transport http slicer http://192.0.2.10:8765/mcp \
  --header "Authorization: Bearer $SLICER_KEY"
codex mcp add slicer --url http://192.0.2.10:8765/mcp --bearer-token-env-var SLICER_KEY
```

A new agent may not ask for prints. Tick "May ask for prints" on the Account page to allow it. The page also
removes agents and shows what each one did.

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

An agent cannot start the printer. `start_print` checks the job and asks you: you get a notification and
the agent gets a link. The page shows the print and the camera, and you confirm with a passkey or a code of
your authenticator app. Without both, your password does. The request waits for 30 minutes and is good for
that print only. In the web interface you start your own prints with two ticks.

It refuses when the printer is busy or reports an error, when the job is for another printer, plate or
filament profile, and when the spool does not hold enough. It subtracts the filament once the printer
reports the print. A print that fails later still counts as fully used: correct the spool with
`save_spool`. See [printing](docs/printing.md) for how it talks to the printer.

## Calibrate a filament

Open one of your filament profiles in the web interface and choose "Calibrate". It leads through three
test prints: temperature, pressure advance and flow. Print each one, add a photo, and choose the best
part. Or give the photo to an agent: it uploads it, reads the value, and saves it to the profile with its
reason. See [calibration](docs/calibration.md).

## Data

Everything lives in `data/`. Back up this folder.

| Path | Holds |
| --- | --- |
| `data/profiles/` | User profiles as a Git repository. `git log` shows every change and its reason |
| `data/models/` | Uploaded STL files |
| `data/slicer.db` | SQLite database with spools, jobs, calibrations, the login and the activity log. Keep it private |
| `data/jobs/` | One folder per job, with its G-code |
| `data/printers.json` | Printers and their addresses. You write this file, the server only changes `plate` |
| `data/calibrations/` | One folder per calibration, with its photos |
| `data/auth-secret` | Protects the login in the database. Keep it private |
| `data/push-keys.json` | Signs notifications. Without it every device has to turn them on again. Keep it private |

To bring profiles from desktop Orca, copy the JSON files from `user/default/` in its configuration
folder to `machine/`, `process/` and `filament/` in `data/profiles/`, then restart the server. It
commits them. Nothing deletes old models and jobs yet.
