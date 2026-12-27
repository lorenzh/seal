# slicer-server

One OrcaSlicer for every computer at home. The server runs in a single container, keeps all
printer, process and filament profiles in one place, and lets coding agents slice over MCP.

**Status:** milestone 2 of [the plan](docs/plan.md). Agents upload an STL, slice it and manage
profiles over MCP. Spools and printing come next.

- Agents (Claude Code, Codex) do everything through MCP.
- Profiles change only through the server. Every change is a Git commit in the data volume.
- A web interface comes later, on top of the same core.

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

There is no login: everyone in the home network can then upload models and change profiles. The server
refuses requests that use another host name than the one in `SLICER_URL`, and requests from websites.

## Connect an agent

```bash
claude mcp add --scope user --transport http slicer http://192.0.2.10:8765/mcp
codex mcp add slicer --url http://192.0.2.10:8765/mcp
```

The agent uploads models with `curl`, so it needs permission to run that. Codex also needs network
access in its sandbox.

## Data

Everything lives in `data/`. Back up this folder.

| Path | Holds |
| --- | --- |
| `data/profiles/` | User profiles as a Git repository. `git log` shows every change and its reason |
| `data/models/` | Uploaded STL files |
| `data/jobs/` | One folder per job, with its record and G-code |

To bring profiles from desktop Orca, copy the JSON files from `user/default/` in its configuration
folder to `machine/`, `process/` and `filament/` in `data/profiles/`, then restart the server. It
commits them. Nothing deletes old models and jobs yet.
