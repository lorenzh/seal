# slicer-server

One OrcaSlicer for every computer at home. The server runs in a single container, keeps all
printer, process and filament profiles in one place, and lets coding agents slice over MCP.

**Status:** milestone 1 of [the plan](docs/plan.md). The container slices one STL from the command
line, with the same result as desktop Orca. MCP comes next. See [slicing](docs/slicing.md) for how to
run it.

- Agents (Claude Code, Codex) do everything through MCP.
- Profiles change only through the server. Every change is a Git commit in the data volume.
- A web interface comes later, on top of the same core.
