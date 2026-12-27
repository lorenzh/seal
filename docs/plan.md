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
                                          └────> printer (Moonraker)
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
2. **MCP.** Upload, `slice`, `get_job` and the profile tools.
   Done when Claude Code and Codex slice from two computers with the same profile, and a profile
   change shows up as a commit.
3. **Spools and printing.** Spool tools, printer state and `start_print`.
   Done when a confirmed test print starts and the used filament is subtracted.
4. **Web interface.** Jobs, G-code preview, profiles and spools on the same core.

## Risks

- **Inherited profile values.** User profiles store only what differs from their parent. The
  [2.5.0 alpha notes](https://www.orcaslicer.com/wiki/releases/release_2_5_0_alpha) say older
  versions silently used defaults for the rest when slicing headless. Pin 2.5 or later and prove it
  in milestone 1.
- **Printer access.** The Ender-3 V3 KE does
  [not ship with Moonraker](https://simplyprint.io/setup-guide/creality/ender-3-v3-ke.md). It needs
  root access. Milestones 1 and 2 do not depend on it.
- **No preview at first.** Until milestone 4, check critical parts by opening the G-code in desktop
  Orca.

## Open questions

- Does the printer already run Moonraker? If not, should it be rooted?
