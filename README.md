<img src="site/brand/seal.webp" alt="Seal, a harbor seal with a coral bandana" width="150" align="right">

# Seal

**Let your AI agent slice, print and calibrate.** Seal is a 3D printing app that your AI agent can use. The
agent connects through MCP, slices your model and prepares the print. The printer only starts when you say so. Seal runs
on your own computer, and there's a [page about it](https://seal.losoft.dev) with [guides](https://seal.losoft.dev/docs/).

- Your agent uploads an STL, slices it and asks for the print. You confirm it.
- In the browser you look at the layers first, on your computer or your phone.
- For a new filament, your agent slices the test prints, reads the values from your photos and saves them in the profile.
- It keeps track of your spools too.
- Every change of a profile is a Git commit with its reason.

<p>
<img src="site/shots/desk.webp" alt="Seal on a computer: four sliced parts and the layers of a plant pot" width="740">
<img src="site/shots/ask.webp" alt="A print request from an AI agent, with the part, the time and two boxes to tick" width="240">
<img src="site/shots/layers.webp" alt="The layers of a plant pot, with a button to pause at one" width="240">
<img src="site/shots/spools.webp" alt="Six spools with the grams that are left" width="240">
</p>

**How far it is:** I print with it on a Creality Ender-3 V3 KE. The connections for other printers only ran against
simulated ones so far, see [Add a printer](#add-a-printer). It runs on Linux, and I haven't tried anything else.

Seal slices with the OrcaSlicer that is installed on your computer, but only through its CLI. The app never opens. Seal is
an independent project and not affiliated with OrcaSlicer.

## Run it

Seal brings no OrcaSlicer along. With Docker, your computer downloads it while it builds the image. Without Docker you
download it yourself. There is no finished image.

**With Docker:**

```bash
mkdir -p data
docker compose up -d --build
```

**Without Docker,** on Linux with an x86-64 processor. You need [Bun](https://bun.sh), Git and the AppImage of
[OrcaSlicer 2.5.5](https://github.com/OrcaSlicer/OrcaSlicer/releases/tag/v2.5.5):

```bash
bun run setup ~/Downloads/OrcaSlicer_Linux_AppImage_Ubuntu2404_V2.5.5.AppImage
bun start
```

The setup leaves an OrcaSlicer that you already use alone. See [without Docker](docs/without-docker.md) for missing
libraries, updates and starting it with the computer.

Both listen on <http://localhost:8765> and on this computer only. To open it to the home network, create a `.env` file
with the address of this computer and start it again:

```bash
SEAL_BIND=0.0.0.0
SEAL_URL=http://192.0.2.10:8765
```

`SEAL_PORT` chooses another port. Then open the address and choose a password. This works once, for the first visitor. As soon as there is a
user, a printer or a profile of your own, nobody can register any more. On such a server choose the password
with this command. Without Docker, leave out `docker compose exec seal` here and in all other commands:

```bash
docker compose exec seal bun src/access-cli.ts password
```

Without a login nobody sees or changes anything. The server also refuses requests that use a host name
which is not in `SEAL_URL`, and requests from other websites. "Account" in the settings adds
passkeys and an authenticator app. To reach the server from outside, put a proxy with HTTPS in front of
it, see [login and access from outside](docs/login.md).

## Web interface

Open the address in `SEAL_URL`. It is made for the phone first and works on larger screens too: add
an STL, choose a spool and a layer height, slice, look at the layers, print. Light and dark follow the
device, or your choice in the settings. "Print…" opens the question that an agent would ask you in the chat.

On its HTTPS address you can install Seal as an app and turn on notifications, both under "Notifications" in the
settings. An iPhone needs the app first: tap Share, then "Add to Home Screen".

## Connect an agent

On an HTTPS address or `localhost`, give the agent the address. It opens a page that asks you:

```bash
claude mcp add --scope user --transport http seal https://seal.example.org/mcp
codex mcp add seal --url https://seal.example.org/mcp
```

At home without HTTPS, for scripts, and when an agent cannot sign in that way, it needs a key. Create it under "Agents" in the settings or here:

```bash
docker compose exec seal bun src/access-cli.ts key add claude
```

It is shown once. Give it to the agent as `SEAL_KEY`:

```bash
claude mcp add --scope user --transport http seal http://192.0.2.10:8765/mcp \
  --header "Authorization: Bearer $SEAL_KEY"
codex mcp add seal --url http://192.0.2.10:8765/mcp --bearer-token-env-var SEAL_KEY
```

Other agents have a form for this: the header is `Authorization` and its value `Bearer`, a space and the key. The
settings show both to copy when you add a key.

Under "MCP" in the settings you choose which tools they have. The ones that delete are off at first, all others are on.

Agents can ask for prints, but only you can start them. The settings remove agents and show what each one
did.

The agent uploads models with `curl`, so it needs permission to run that. Codex also needs network
access in its sandbox.

## Add a printer

| Connection | For | Tested with |
| --- | --- | --- |
| Creality | Ender-3 V3 KE with its stock firmware | Ender-3 V3 KE |
| Klipper with Moonraker | Voron, Sovol, Qidi, rooted Creality and others | Not yet |
| PrusaLink | Prusa MK4, MINI, XL, CORE One, MK3 with PrusaLink | Not yet |
| Bambu Lab | A1, A1 mini, A2L, P1P, P1S, P2S, X1, H2S in Developer Mode | Not yet |
| Elegoo and OpenCentauri | Centauri Carbon, not the Carbon 2 | Not yet |

**Not yet** means that it only ran against a simulated printer. Stay next to your first print, and
[tell us](docs/printing.md#try-a-connection-on-a-real-printer) how it went.

Give the printer a fixed address in the router, then choose "Add printer" under Settings, Printers. "Test connection"
looks whether the right kind of printer answers there. Only you can add, change and remove printers. Agents see
neither their addresses nor their passwords.

Webcams and other cameras in your network can watch a printer too, up to three for more angles, also for the print
monitoring. See [cameras](docs/camera.md).

A filament profile belongs to the printers it is made for, so a spool works with those only.

The build plate is the one that is on the printer now. Slicing uses it by default, and a job for another
plate does not print. Change it on the Printers page when you change the plate.

## Files

The Files page holds all models (STL) and documents (PDF and Markdown). Sort them into projects, and into folders
inside a project, or leave them outside of both. Documents open right in the app, for example the assembly
instructions of a project. "Select" moves or deletes several files, or slices several models together.

Agents see the same files. They upload, write and correct Markdown documents, create projects and folders, rename and
move. They delete only when you turned that on. They read the documents of a project too, so put there what they should know about it.

## Slice

Add an STL in the web interface, choose one on the Files page, or let an agent upload one. "On the plate" turns and scales it, prints several
copies, or adds more models to the same plate. They all use the same spool and settings. The server puts the
pieces next to each other and says when they do not fit.

"Only for this print" changes the infill, support and speed without a new profile, and lets the printer pause at a
height, for example to put in a nut. You can also set a pause at a layer in the preview. Agents can do the same.

## Print

An agent cannot start the printer. `start_print` checks the job and asks you: you get a notification and
the agent gets a link. The page shows the print and the camera, and you confirm with a passkey or a code of
your authenticator app. Without both, your password does. The request waits for 30 minutes and is good for
that print only. In the web interface you start your own prints with two ticks.

It refuses when the printer is busy or reports an error, when the job is for another printer, plate or
filament profile, and when the spool does not hold enough. It subtracts the filament once the printer
reports the print. A print that fails later still counts as fully used: correct the spool with
`save_spool`.

The Printers page pauses, resumes and stops a print. An agent can only ask for that, or for moving the head to a
position, and you confirm it like a print. With notifications on, your phone tells you when a
print is finished, failed or paused by itself. See [printing](docs/printing.md) for how it talks to the printer.

### Watch a print

A part that comes off the plate can end as a lump around the nozzle. Two things help, both are off at first:

- **Emergency pause.** Tick it when you start a print, or on the Printers page while it runs. An agent that watches
  the camera may then pause this one print without asking. You get a notification. When you do not answer within 10
  minutes, Seal stops the print. Ask your agent to "watch the print" to use it.
- **Print monitoring.** Seal sends photos of a running print to a model by [TypeSafe](https://typesafe.ai) and tells
  you when something looks wrong. You choose how often. It needs an API key, which you enter in the settings. If
  you allow it there, it also pauses the print when a second check confirms a problem that you chose. Nobody knows
  yet how often it is right. "Checks" shows every photo and answer.

**Do not rely on either of them.** The pause was only tested with one setup, an Ender-3 V3 KE with its own camera. Keep an
eye on your printer while it prints. If it can detect failed prints itself, use that, alone or together with Seal. See [monitoring](docs/monitoring.md).

## Calibrate a filament

Open one of your filament profiles in the web interface and choose "Calibrate". It leads through three
test prints: temperature, pressure advance and flow. Print each one, add a photo, and choose the best
part. Or give the photo to an agent: it uploads it, reads the value, and saves it to the profile with its
reason. See [calibration](docs/calibration.md).

## Data

Everything lives in `data/`. Back up this folder, see [backup and restore](docs/backup.md).

| Path | Holds |
| --- | --- |
| `data/profiles/` | User profiles as a Git repository. `git log` shows every change and its reason |
| `data/models/` | Uploaded STL files |
| `data/documents/` | Uploaded PDF and Markdown files |
| `data/seal.db` | SQLite database with printers and their passwords, the API key of the monitoring, spools, projects, jobs, calibrations, settings, the login and the activity log. Keep it private |
| `data/jobs/` | One folder per job, with its G-code |
| `data/calibrations/` | One folder per calibration, with its photos |
| `data/inspections/` | Photos that the monitoring sent. They go with their job |
| `data/auth-secret` | Protects the login in the database. Keep it private |
| `data/push-keys.json` | Signs notifications. Without it every device has to turn them on again. Keep it private |

To bring profiles from desktop Orca, copy the JSON files from `user/default/` in its configuration
folder to `machine/`, `process/` and `filament/` in `data/profiles/`, then restart the server. It
commits them.

You delete files, jobs, spools and your own profiles on their pages in the web interface. Agents can do that too
when you turn on the tools for it, under "MCP" in the settings. A job takes
its G-code and the checks of its prints with it, but its model stays on the Files page. A deleted model stays on the disk until the last job
that needs it is gone. A project takes everything in it along. Deleted profiles stay in the Git history.

Seal deletes a job by itself when nobody sliced or printed it for 30 days. Change that, or turn it off, under
"Old jobs" in the settings. Calibrations stay.

Older versions kept the printers in `data/printers.json`. The server takes that file over when it starts, and
renames it to `printers.json.imported`.

## Help

Something doesn't work, or you tried another printer? [Open an issue](https://github.com/lorenzh/seal/issues/new/choose).
Questions and ideas go into the [discussions](https://github.com/lorenzh/seal/discussions). For a security problem, please
read [SECURITY.md](SECURITY.md) first.

If you want to change something, read [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md). The second one is
written for coding agents, and people find the commands and the rules there too. [The plan](docs/plan.md) explains the design.

## License

[MIT](LICENSE). OrcaSlicer isn't part of this repository. You download it yourself, or your computer does when it builds
the image. It has its own license, the [AGPL-3.0](https://github.com/OrcaSlicer/OrcaSlicer/blob/main/LICENSE.txt). The components in
`web/libs/ui` come from [Spartan](https://github.com/spartan-ng/spartan) and are [MIT](web/libs/ui/LICENSE) too, and the fonts in `site/fonts` are under
the SIL Open Font License.
