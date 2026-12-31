# Security

Seal can start a printer that gets hot and moves by itself, and it holds the passwords of your printers. So please don't
open a public issue for a security problem.

**Report it here:** [Report a vulnerability](https://github.com/lorenzh/seal/security/advisories/new). Only I can read that.
Say what an attacker needs, what they reach, and how to try it. Leave out real keys, addresses and photos.

I work on Seal alone and in my free time, so an answer can take a few days. Only the newest version on `main` gets fixes.

## What counts

Anything that gets around one of these rules:

- Without a login nobody sees or changes anything.
- An agent can't start, resume, stop or move a printer by itself. It may pause a print when the owner turned the emergency
  pause on for that print.
- An agent can't delete anything until the owner turns on the tool for it.
- An agent doesn't see the address or the password of a printer or a camera.
- The password of a printer goes to that printer only, and the API key of the monitoring to TypeSafe only.
- An uploaded file never runs as a page of Seal.

## What we know already

- `data/seal.db` holds the passwords of the printers and the API key unencrypted, because the server needs them for every
  request. Whoever can read the folder `data/` has them.
- The tools that you turn off under "MCP" are gone for agents over MCP. An agent with a key can still use the API of
  the web interface, as far as agents may.
- Most printers talk without encryption in your home network. Seal can't change that.

Put a proxy with HTTPS in front of Seal before you open it to the internet, see [login](docs/login.md).
