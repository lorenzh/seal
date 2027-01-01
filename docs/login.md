# Login and access from outside

One owner uses the server, with a password or passkeys. Agents have an access of their own. Nothing else
gets in: only the files of the web interface are public, and they hold no data.

[Better Auth](https://better-auth.com) does the cryptography: passwords, codes, passkeys, sessions and the
sign-in of agents. `src/auth/` holds our rules around it. Only the few Better Auth routes that agents need
are open, see `src/login.ts`.

There is one user. The first visitor can make it by choosing a password, but only while there is no user, no
printer and no own profile. After that only the `password` command on the server helps, see below.

## Who can do what

| | Signs in with | May |
| --- | --- | --- |
| Owner | Password, plus a code when the authenticator app is on. Or a passkey alone | Everything |
| Agent | A sign-in that the owner allowed, or a key | Everything except changing the login and starting prints. It asks the owner for those |
| Link from an agent tool | `?key=` in the address | One kind of request to one path, for an hour |

- A passkey counts as two factors, because the device always checks a fingerprint, face or PIN.
- Changing the login asks for the password again, so an open browser is not enough.
- A browser stays signed in until it was not used for 30 days.
- `curl` commands of agents use links, because an agent does not know its own key. Links stop working when
  the server restarts.

## Agents

**Sign-in.** On an HTTPS address or `localhost` an agent needs only the address of `/mcp`. It opens a page
that names the agent, its website and where the answer goes, and asks the owner. This is OAuth. Agents
identify themselves by the address of a document on their website, so there is no open registration. A
sign-in is valid only for the address it was made on.

**Key.** For scripts, and for agents that use the address at home without HTTPS. Create one under "Agents"
in the settings or with the command below. It is shown once.

**Tools.** The owner chooses under "MCP" in the settings which tools agents have, the same for all of them. A tool that is
off is not listed and refuses calls, and the instructions of the server name it, so that agents work without it. The
names and words are in `src/core/agent-tools.ts`, and a new tool is on. This only limits `/mcp`: a key also opens `/api`,
where an agent can do the same with its own requests. An agent that signed in has no access there.

An agent is looked up at every call. Removing it in the settings works at once, and drops the requests that still wait.

## Prints that agents ask for

`start_print` starts nothing. It makes a request in `src/core/print-requests.ts`, and only the signed-in owner
can confirm it. An open browser is not enough for that: the owner proves again that they are there, with a
passkey, or with a code when the authenticator app is on, or else with the password. This keeps an agent
from claiming a yes that nobody gave.

- A request is good for one print and 30 minutes. When the printer is not ready, it keeps waiting. After a
  start that failed halfway, the agent has to ask again.
- Requests are in memory and gone after a restart.
- An agent can have five waiting requests. Asking for the same print again sends no second notification.

## Pause, resume and stop

The owner does this on the Printers page without proving again who they are: in an emergency every second
counts.

Agents ask for it with `control_printer`, to move the head with `move_position` and to heat with `set_temperature`.
That works like a print that an agent asks for: `src/core/control-requests.ts` holds the request, and only the owner lets it happen, with a passkey, code
or password. A request is good for one command and 10 minutes, and for the print that ran when the agent
asked. When the command fails, the agent has to ask again. `src/core/requests.ts` has what both kinds share.

The emergency pause is the exception: the owner turns it on for one print, and then an agent may pause that print
without asking. See [monitoring](monitoring.md).

Turning a heater off is another one: it only makes the printer safer, so agents do that at once with
`set_temperature` and 0. During a print or a pause it is refused. Whatever Seal heated goes off after 15 minutes, see
[printing](printing.md#heating).

## Notifications

They come when an agent asks for a print or for control of a printer, when a print ends or needs help, see
[printing](printing.md), and when someone used the emergency pause or a check found something, see
[monitoring](monitoring.md).

Under "Notifications" the owner chooses which of these arrive, for all devices at once. All are on at first.
`src/auth/open.ts` gives every notification a kind and asks `src/core/settings.ts` before it sends one. The app
still shows everything, and turning a kind off changes nothing else: an emergency pause still ends in a stop
after 10 minutes, also when nobody was told.

`src/push/` sends them through the push service of the browser maker, encrypted for the device. The service
sees when one is sent, but not what it says. The server sends only to the services of Google, Mozilla, Apple
and Microsoft. Signing out turns them off on that device.

When a push service says that a device is gone, the server forgets it and notes that in the activity. The next
time Seal opens there it signs the device up again and sends a test notification.

## Activity

"Activity" in the settings lists sign-ins, prints and changes, with "You" or the name of the
agent. Failed sign-ins in a row are counted in one entry. Entries are deleted after a year.

New actions belong in the log: call `Audit` in the core, not in the API or the MCP tools.

Not in the log are slicing jobs, new calibrations with their photos and suggested values, and the checks of prints with
their ratings. They change no printer and no profile. Deleting a job or a photo of a calibration is in the log, and so is a
calibrated value that gets into a profile.

## Against guessing

- Passwords have at least 12 characters and are checked one after the other. A wrong one costs a second, and
  more than five waiting attempts are refused.
- After five wrong codes in a row, codes are refused for 15 minutes. Passkeys still work meanwhile.
- When confirming a print, wrong codes are counted separately with the same limit. Better Auth counts them only
  while signing in.
- A code works once. So does each of the eight recovery codes.

A stranger can slow down the password login by trying all the time, but not passkeys, open browsers and
agents. Limit requests in the proxy when that happens.

`.github/workflows/audit.yml` checks every day whether a package that ships has a known security hole.
GitHub sends an email when it fails.

## Behind a proxy

The proxy adds HTTPS. Passkeys need that, and they belong to the host name they were made on. List the
public address first and the one at home after it in `.env`:

```bash
SEAL_BIND=0.0.0.0
SEAL_URL=https://seal.example.org,http://192.0.2.10:8765
```

The proxy has to pass on every path, also `/.well-known/`, and the `Host` header, allow large uploads, and wait 60 seconds for an answer. For
nginx:

```nginx
location / {
  proxy_pass http://192.0.2.10:8765;
  proxy_set_header Host $host;
  proxy_read_timeout 90s;
  client_max_body_size 512m;
}
```

Caddy needs only `reverse_proxy 192.0.2.10:8765`. An answer "Invalid Host" means that the header or
`SEAL_URL` does not fit.

At home over plain HTTP the password travels unprotected through your own network. Use the public address
there too when that matters.

## Keys and a lost password

```bash
docker compose exec seal bun src/access-cli.ts key add claude
docker compose exec seal bun src/access-cli.ts key list
docker compose exec seal bun src/access-cli.ts key remove claude
docker compose exec seal bun src/access-cli.ts password
```

`password` asks for a new password. It makes the user when there is none, and otherwise forgets the second
factor, the passkeys, every open browser and the agents that signed in through one. Agents with a key stay.

## Files to keep private

`data/seal.db` holds the password hash, the hashes of the keys and the encrypted secret of the
authenticator app. `data/auth-secret` is the key to that. Without it, open browsers, sign-ins of agents and
the authenticator app stop working. `data/push-keys.json` signs
notifications. Never put any of them in a shared or online backup.
