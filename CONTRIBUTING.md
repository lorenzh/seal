# Contributing

I work on Seal alone and in my free time. Help is welcome, but an answer can take a few days.

## Try it with your printer

This helps the most. I only have an Ender-3 V3 KE, and the other connections only ran against simulated printers. Follow
[these steps](docs/printing.md#try-a-connection-on-a-real-printer), then
[tell me how it went](https://github.com/lorenzh/seal/issues/new?template=printer.yml), also when everything worked.

## Report a problem

[Open an issue](https://github.com/lorenzh/seal/issues/new/choose). Issues are public, so leave out passwords, keys,
addresses and photos that show your home. For a security problem, read [SECURITY.md](SECURITY.md) instead. Questions and
ideas go into the [discussions](https://github.com/lorenzh/seal/discussions).

## Change something

For more than a small fix, please open an issue first. Then you don't build something that I can't take.

You need [Bun](https://bun.sh) and Docker. You don't need a printer, because the tests bring simulated ones.

```bash
bun install
bun run build:web
bun run dev
```

Then open <http://localhost:8790>. The password is `seal-development`. It slices for real, but its printer is simulated and
its data is gone when you stop it.

Before you open a pull request:

```bash
bun run check
bun test
bun run test:web
```

After a change to `src/orca/`, `src/core/`, `scripts/` or the `Dockerfile`, run `bun run test:orca` too. GitHub runs it as well
for a pull request that changes them.

[AGENTS.md](AGENTS.md) says where things go and which rules a change has to keep. The most important one: nothing starts a
print without the yes of the owner. You can use an AI agent for your change, but read what it wrote and try it before you
send it.

- Write code, documentation and commit messages in English.
- Start a commit message with its kind, like `fix: keep the spool after a stopped print`.
- Never add real data: no profiles, G-code, camera photos or printer addresses.
- Don't add OrcaSlicer or a finished image to the repository.

What you send is under the [MIT license](LICENSE), like the rest.
