# slicer-server

One OrcaSlicer for every computer at home. The server runs in a single container, keeps all
printer, process and filament profiles in one place, and lets coding agents slice over MCP.

**Status:** planning. There is no code yet. See [the plan](docs/plan.md) for the design and the
milestones.

- Agents (Claude Code, Codex) do everything through MCP.
- Profiles change only through the server. Every change is a Git commit in the data volume.
- A web interface comes later, on top of the same core.
