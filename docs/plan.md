# Plan

## Goal

Orca profiles are copied between computers by hand today. The server becomes their only home, and
agents slice through it from any computer on the home network.

In scope first: profiles, slicing, printers, filament spools and an MCP interface.
Later: a web interface, then a second printer. Out of scope: WebMCP, access from outside the home
network, and a slicer of our own.

## Design

One container on the Ubuntu machine holds one process and a pinned OrcaSlicer.

```text
Claude Code, Codex ──MCP over HTTP──┐
                                    ├─> core ──> Orca CLI
later: web interface ──HTTP API─────┘     ├────> profiles (Git, data volume)
                                          ├────> jobs and spools (data volume)
                                          └────> printer (stock Creality interface)
```

The core owns every rule. MCP tools, and later the web interface, only translate requests into core
calls. That is what lets us add the web interface without touching slicing or profiles.

### One slice, start to finish

1. The agent uploads an STL over HTTP and gets a model id. Files never travel inside an MCP call.
2. It calls `slice` with a model, printer, process and filament.
3. The core resolves the profiles, runs Orca headless and stores the job: G-code, print time,
   filament use, Orca version, profile commit and model hash.
4. The agent reads the result with `get_job`. A failed job carries Orca's error output.
5. After the user says yes in the chat, the agent calls `start_print`.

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
| `start_print` | Send a finished job to the printer and start it |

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
   **Built** and tested against a simulated printer. Reading the state works on the real one. Open: the
   test print. See [printing](printing.md).
4. **Web interface.** Jobs, G-code preview, profiles and spools on the same core.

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
- **No preview at first.** Until milestone 4, check critical parts by opening the G-code in desktop
  Orca.
