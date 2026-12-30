# When something doesn't work

## The print doesn't start

Seal shows the reason next to "Print…".

| Seal says | What to do |
| --- | --- |
| The printer has the … plate | Change the plate on the Printers page, or slice the job for that plate |
| Not enough filament on this spool | Choose another spool, or correct the grams |
| The printer is not reachable | Look if it's on, and if its address is still the same |
| The printer needs attention | Look at its display |
| This print is for … | The spool has another filament profile. Choose a spool that fits, or slice again |

If Seal says that the print was sent but didn't start, look at the printer before you try again.

## Slicing fails

The job shows what OrcaSlicer said. These are common:

- The part is larger than the plate. Turn it or make it smaller under "On the plate".
- The filament doesn't support the plate. Choose another plate.
- The file isn't a binary STL. Seal doesn't open text STL, 3MF or STEP files. Export it again from your CAD program.

## The agent doesn't find Seal

- The address has to end with `/mcp`.
- With a plain `http://` address, the sign-in only works on `localhost`. Use [a key](connect-an-agent.md#with-a-key) or [HTTPS](https.md).
- A tool is missing? Look in Settings under MCP, then reconnect the agent.
- The agent can't upload a model? It needs permission to run `curl`, and Codex also needs network access in its sandbox.

## "Invalid Host"

The address in your browser isn't in `SEAL_URL`. Add it to `.env` and start Seal again.

## I forgot my password

Set a new one on the computer that runs Seal:

```bash
docker compose exec seal bun src/access-cli.ts password
```

Without Docker, leave out `docker compose exec seal`. This also removes your passkeys, the authenticator app and the agents that signed in. Agents
with a key stay.

## No picture from the camera

Seal can use the camera of the Creality, Moonraker and Elegoo connections, and of the Bambu Lab A1, A2L and P1. With Moonraker, the
picture has to come from the printer itself. For all others, [add a camera of your own](cameras.md).

## Something else

[Open an issue](https://github.com/lorenzh/seal/issues) with the message that you see. For a security problem, read
[SECURITY.md](../../SECURITY.md) first.
