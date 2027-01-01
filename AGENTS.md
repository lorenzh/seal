# Agent Instructions

Seal runs OrcaSlicer in a container, or directly on Linux, and offers slicing and shared profiles over MCP and in a
web interface.
Read [docs/plan.md](docs/plan.md) before the first change: it holds the design, milestones and risks.

## Status

Milestones 1 to 5 are done, 6 to 8 are built: a library of models and documents, slicing, profiles, spools, printing and guided calibration over MCP and in
the web interface, access from outside, printers of other makers, and watching prints.
Printing works on a real Ender-3 V3 KE. The connections for other printers only ran
against simulated ones. Read [docs/slicing.md](docs/slicing.md) before changing how Orca is
called, [docs/printing.md](docs/printing.md) before changing how the printer is called,
[docs/calibration.md](docs/calibration.md) before changing the calibration prints,
[docs/login.md](docs/login.md) before changing who may do what,
[docs/backup.md](docs/backup.md) before adding a table that a backup needs,
[docs/monitoring.md](docs/monitoring.md) before changing the emergency pause or the checks of prints, and
[docs/web.md](docs/web.md) before changing the web interface.

| Command | Does |
| --- | --- |
| `bun install` | Install the development tools |
| `bun run check` | Biome and type check |
| `bun run format` | Fix formatting and simple lint findings |
| `bun test` | Fast tests. Skips the ones that need Orca |
| `bun run test:orca` | All tests in the container, against the pinned Orca |
| `bun run build:web` | Install and build the web interface |
| `bun run test:web` | Tests of the web interface |
| `bun run db:generate` | Write a migration after a change to `src/db/schema.ts` |
| `bun run db:auth` | Write `src/db/auth-schema.ts` again after a Better Auth upgrade or option. Then run `db:generate` |
| `bun run dev` | The server with real slicing, a simulated printer and throwaway data on port 8790 |
| `bun run build` | Build the `seal` image |
| `bun run setup <AppImage>` | Prepare `.orca/` and the web interface to run without Docker |
| `bun start` | Run the server without Docker |
| `docker compose up -d --build` | Run the server on port 8765 |

Run `bun run test:orca` after every change to `src/orca/`, `src/core/`, `scripts/` or the `Dockerfile`.

## Stack

Bun, strict TypeScript, `bun test`, Biome. The web interface has its
own `package.json`, because Angular needs an older TypeScript: Angular, Spartan, Tailwind, Vitest.

## Where things go

Create a folder with its first file, not before.

| Path | Holds |
| --- | --- |
| `src/core/` | Rules for files, profiles, jobs, spools and printers. Knows nothing about MCP or HTTP |
| `src/db/` | Tables, migrations, and the takeover of the old JSON files |
| `src/orca/` | The only code that starts the Orca CLI |
| `src/printer/` | The only code that talks to a printer. `printer.ts` has the rules for all, `camera.ts` reads cameras next to a printer, every other file one protocol |
| `src/vision/` | The only code that sends photos to a model, and that prepares them for it |
| `src/mcp/` | MCP tools. Each one checks its input and calls the core |
| `src/mcp/skills/` | Guides for agents, served as MCP skills and through `read_guide`. Change them together with the tools they name |
| `src/auth/` | Who may use the server: owner, agents and the only code that calls Better Auth |
| `src/push/` | The only code that talks to push services |
| `src/login.ts` | Sign-in routes, and who sent a request. The rules are in `src/auth/` |
| `src/api.ts` | The JSON API of the web interface. Checks its input and calls the core |
| `src/http.ts` | Routes for MCP, the API, uploads, downloads and the web interface |
| `scripts/` | Steps of the image build |
| `site/` | The project page. Its texts are true for `main` |
| `web/src/app/` | The web interface |
| `web/libs/ui/` | Spartan components, copied in and adjusted |
| `test/fixtures/` | Small STL files and example profiles |

Example: a new `duplicate_profile` tool gets its rule and test in `src/core/`, and a thin tool in
`src/mcp/`.

## Rules

- Keep logic out of `src/mcp/` and `src/api.ts`. Both use the core.
- Pin the exact OrcaSlicer version. An upgrade is its own change and compares G-code before and after.
- Record the Orca version and profile commit with every job.
- Never start a print without the user's explicit yes for that job. Tests use the simulated printers in `test/`.
- Agents only ask for prints, and to pause, resume, stop, move or heat. Every new way to make the printer do
  something needs `requireOwner` in the core, and the proof of the owner when an agent asked. Turning a heater off
  needs neither, but never during a print.
- Whatever Seal heats, it turns off again. `src/core/heating.ts` stores when, before the printer gets the command.
- The emergency pause is the exception. While the owner turned it on for a print, an agent may pause exactly
  that print, and Seal stops it when nobody answers. `src/core/guard.ts` decides. Never let it start, resume or
  move anything, and never turn it on by default. The checks of `src/core/inspections.ts` pause through it too, only
  while the owner allows that for this print or in the settings, and only when a second check with new photos agrees.
- The API key of the monitoring is a secret like that of a printer. It goes to TypeSafe and nowhere else.
- The secret of a printer never leaves the server, except to that printer. No API answer, MCP tool, log or error
  contains it, and none that an agent reads contains an address: `reasonOf` in `src/printer/printer.ts` cuts it out. The address of a camera is such a secret too, because it can contain a password. Say with which real printers a connection was tested, in `testedWith`, and nothing more.
- Only the owner deletes, and an agent with a tool for it that the owner turned on. Every such tool is off at
  first, and the core checks it with `requireTool`. What belongs together goes together: `src/core/cleanup.ts` decides. A model stays on the disk while the library or a job needs it.
- Uploaded files are not trusted. Never serve one so that a browser opens it as a page of this server.
- Every new route is private unless it is a page of the web interface. `PRIVATE` in `src/http.ts` decides.
- Write every change by a person or agent to the activity log, with `Audit` in the core. [docs/login.md](docs/login.md#activity)
  names the few exceptions.
- Never edit a migration that was deployed. Add a new one.
- Keep profiles, models, documents, G-code, spools, photos and printer addresses in the data volume, never in this
  repository.
- Write code, documentation and commit messages in English.

## Worktrees

`worktrees.mode: parallel`

- Give each parallel writer or competing implementation its own worktree and branch.
- Reuse a suitable checkout already assigned to that task. Leave borrowed checkouts in place.
- After the work is finished and the push is verified, remove only clean, task-created worktrees and
  keep the branches.
<!-- collie-setup:start -->
This project uses the Collie plugin from lorenzh-collie. Resolve every Collie skill and follow-up through the collie: namespace or its verified plugin directory. Never read project-local or other providers’ copies as a fallback. If the configured provider is missing or ambiguous, ask before loading.
Use collie for unclear development goals and collie-help for stack questions. Answer simple standalone questions directly. Handle one local, reversible edit directly when the target and expected result are clear. Check existing behavior first, run a focused check and inspect the diff. For other tasks, including permissions, compatibility, record identity and shared behavior, load the matching skill. Honor explicit skill requests. Reuse earlier results.
Before changing this rule, consult collie-setup from the selected source. Preserve custom instructions.
<!-- collie-setup:end -->
