# Plan

## Goal

Orca profiles are copied between computers by hand today. The server becomes their only home, and
agents slice through it from any computer on the home network.

In scope first: profiles, slicing, printers, filament spools and an MCP interface.
Since milestone 4 also a web interface. Since milestone 5 also guided calibration. Since milestone 6 also
access from outside the home network. Since milestone 7 also printers of other makers.
Out of scope: WebMCP and a slicer of our
own.

## Design

One container on the Ubuntu machine holds one process and a pinned OrcaSlicer.

```text
Claude Code, Codex ──MCP over HTTP──┐
                                    ├─> core ──> Orca CLI
Web interface ───────HTTP API───────┘     ├────> profiles (Git, data volume)
                                          ├────> jobs and spools (data volume)
                                          └────> printers (one connection per kind)
```

The core owns every rule. The MCP tools and the HTTP API only translate requests into core calls, so
an agent and the web interface always get the same answer.

### One slice, start to finish

1. The agent uploads an STL over HTTP and gets a model id. Files never travel inside an MCP call.
2. It calls `slice` with a model, printer, process and filament.
3. The core resolves the profiles, runs Orca headless and stores the job: G-code, print time,
   filament use, Orca version, profile commit and model hash.
4. The agent reads the result with `get_job`. A failed job carries Orca's error output.
5. The agent calls `start_print`. The user gets a notification and confirms the print in the web interface.

### Profiles

- Profiles stay in Orca's JSON format.
- `get_profile` returns a revision. `save_profile` needs it and fails if the profile has changed
  since, so two agents cannot overwrite each other.
- Every save is a commit with a reason.

### MCP tools

| Tool | Purpose |
| --- | --- |
| `list_profiles` | List profiles by kind |
| `get_profile` | Read one profile with inherited values resolved, and its revision |
| `save_profile` | Create or change a profile, with a reason |
| `list_printers` | Show printers and their state |
| `list_spools` | Show spools and remaining weight |
| `save_spool` | Add or correct a spool |
| `slice` | Slice a model with chosen profiles |
| `get_job` | Read status, result or error |
| `start_print` | Ask the owner to print a finished job |
| `get_print_request` | Read what became of that request |
| `start_calibration` | Slice a calibration print for a filament profile |
| `list_calibrations` | Show the calibrations of a filament profile |
| `list_jobs` | Find earlier jobs and when they were printed |
| `get_camera_photo` | Show what the camera of a printer sees |
| `emergency_pause` | Pause a print at once, when the owner turned that on for it |
| `get_checks` | Read what the print monitoring saw, with its photos |
| `get_calibration` | Read one calibration with its photos |
| `suggest_calibration` | Suggest a value with a reason |
| `accept_calibration` | Save the suggestion to the profile |
| `delete_job`, `delete_file`, `delete_folder`, `delete_spool`, `delete_profile`, `delete_calibration_photo` | Delete one thing. Off until the owner turns them on |

## Milestones

Each one is useful by itself.

1. **Orca in the container.** Slice one STL with the existing PETG profile.
   Done when temperatures, layer height, print time and filament use match desktop Orca.
   **Done** with Orca 2.5.4 and `CR-PETG @Ender-3 V3 KE-all`: the toolpath is identical. See
   [slicing](slicing.md).
2. **MCP.** Upload, `slice`, `get_job` and the profile tools.
   Done when Claude Code and Codex slice from two computers with the same profile, and a profile
   change shows up as a commit.
   **Done.** Both agents sliced on the server's own computer. Instead of a second computer, a separate
   container uploaded, sliced and downloaded over the LAN address, and a phone on the home network
   downloaded the G-code.
3. **Spools and printing.** Spool tools, printer state and `start_print`.
   Done when a confirmed test print starts and the used filament is subtracted.
   **Done.** The first real print started from the server, ran without an error, and its filament was
   subtracted once. See [printing](printing.md).
4. **Web interface.** Jobs, G-code preview, profiles and spools on the same core.
   Done when a phone can upload, slice, preview and print.
   **Built** and tested in a browser against real slicing and a simulated printer. Open: a print started
   from the phone. See [web](web.md).
5. **Guided calibration.** For each filament profile, the web interface leads through the calibration
   prints. The user uploads a photo of each result, and the value found is saved to the profile with a
   reason.
   Decided: temperature, pressure advance and flow, in this order. An agent reads the photo over MCP and
   suggests a value and saves it, or the user does in the web interface. The server itself uses no AI for this.
   Done when one filament went through all three on the real printer.
   **Done.** One PLA went through all three on the real printer. An agent read the photos and saved the
   values. Retraction and the maximum flow come later. See [calibration](calibration.md).
6. **Access from outside.** Login with second factor and passkeys, sign-in for agents, prints that the
   owner confirms, notifications, an installable app, an activity log, and SQLite instead of JSON files.
   Done when the owner and an agent use the server through a proxy from outside the home network.
   **Built** and tested in a browser, with the identity of Claude Code. Open: a real agent and phone through
   a real proxy. See [login](login.md).
7. **Printers of other makers.** Moonraker, PrusaLink, Bambu Lab and Elegoo next to the stock Creality interface,
   with the profiles of all vendors in Orca.
   Done when each one printed on a real printer.
   **Built** and tested against simulated printers. Only the Ender-3 V3 KE is tested for real. Open: people with
   the other printers. See [printing](printing.md).
8. **Watching prints.** An emergency pause that the owner turns on for one print, and checks of the camera by a model.
   Done when the pause and the stop after it worked on the real printer, and when enough rated checks show how often
   the model is right.
   **Built** and tested against simulated printers and answers. Open: both of the above. See
   [monitoring](monitoring.md).

## Risks

- **Inherited profile values.** User profiles store only what differs from their parent. The
  [2.5.0 alpha notes](https://www.orcaslicer.com/wiki/releases/release_2_5_0_alpha) say older
  versions silently used defaults for the rest when slicing headless. Proven in milestone 1: the pinned
  version resolves them, and fails when a parent is missing.
- **Filament for another printer.** Orca's CLI refuses a process that does not fit the printer, but
  accepts any filament. A K1 PETG on the KE heats to 250 °C without a warning. The core checks this
  itself since milestone 2.
- **Silent mistakes in profiles.** Orca reads `21O` as 21 and drops misspelled settings without an
  error. `save_profile` has Orca read the profile and refuses values that come back different.
- **Build plate.** The plate decides the bed temperature, and Orca's CLI assumes `Cool Plate`. `slice`
  needs it as an input, next to printer, process and filament.
- **Printer access.** Use the stock interface of the Ender-3 V3 KE, the one its web page uses: upload
  G-code over HTTP and start the print over the WebSocket on port 9999. Orca does this for the KE
  [since 2.5.1](https://github.com/orcaslicer/orcaslicer/wiki/releases/release_2_5_1); its
  [source](https://github.com/SoftFever/OrcaSlicer/blob/main/src/slic3r/Utils/CrealityPrint.cpp)
  shows the requests. It is not a documented API, so a firmware update can break it. Prove it in
  milestone 3. Rooting the printer and installing Moonraker is only the fallback.
- **Protocols nobody promised.** Bambu Lab and Elegoo do not document theirs, and a firmware update can break them.
  A print counts only when the printer reports it, so a change shows up as an error and not as a wrong success.
- **The preview is our own.** It draws the printed lines of the G-code, without travel moves, seams or
  speeds. Open critical parts in desktop Orca as well.
