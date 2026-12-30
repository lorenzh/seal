# Install Seal

You need a Linux computer that stays on while you print. I haven't tried anything else.

## With Docker

```bash
git clone https://github.com/lorenzh/seal.git
cd seal
mkdir -p data
docker compose up -d --build
```

The build downloads OrcaSlicer to your computer. Seal only uses its CLI.

## Without Docker

You need Linux on x86-64, [Bun](https://bun.sh), Git and the AppImage of
[OrcaSlicer 2.5.5](https://github.com/OrcaSlicer/OrcaSlicer/releases/tag/v2.5.5).

```bash
git clone https://github.com/lorenzh/seal.git
cd seal
bun run setup ~/Downloads/OrcaSlicer_Linux_AppImage_Ubuntu2404_V2.5.5.AppImage
bun start
```

If a library is missing, or if Seal should start with the computer, see [Without Docker](../without-docker.md).

## Choose a password

Open <http://localhost:8765> and choose a password with at least 12 characters. This works once. After that, nobody else
can register.

## Open it on your phone

At first, only the computer that runs Seal can open it. For your home network, create a file named `.env` in the folder
`seal`. Use the address of that computer instead of `192.0.2.10`:

```bash
SEAL_BIND=0.0.0.0
SEAL_URL=http://192.0.2.10:8765
```

Start Seal again, with `docker compose up -d` or `bun start`. Your phone can now open the address in `SEAL_URL`.

Notifications, passkeys and the sign-in of agents need HTTPS. If you want those on your phone, or if you want to use
Seal away from home, [set up HTTPS](https.md).

Next, [connect your agent](connect-an-agent.md).
