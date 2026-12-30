# Run Seal without Docker

Tested on Ubuntu 24.04. Other Linux distributions should work when OrcaSlicer itself starts there. macOS and Windows do
not work yet.

## What the setup does

`bun run setup <AppImage>` unpacks a copy of your OrcaSlicer into `.orca/` in this folder and prepares it:
a list of its profiles from [its repository](https://github.com/OrcaSlicer/OrcaSlicer) and its calibration models. Then
it builds the web interface. It takes a minute or a few, needs the internet, and about 1.5 GB of space for everything. Your own OrcaSlicer and its profiles stay as
they are.

It takes only the version that the `Dockerfile` names, because another one can slice differently.

## Libraries

OrcaSlicer needs the libraries of its window, even though Seal never opens one. A desktop has most of them. On a server
with Ubuntu 24.04:

```bash
sudo apt install git \
  libegl1 libgl1 libglx0 libgstreamer-plugins-base1.0-0 libgstreamer1.0-0 \
  libgtk-3-0t64 libice6 libmspack0t64 libopengl0 libsecret-1-0 libsm6 libwayland-egl1 \
  libwayland-server0 libwebkit2gtk-4.1-0
```

## Start it with the computer

Save this as `~/.config/systemd/user/seal.service`, with the folder of Seal and the path that `which bun` shows:

```ini
[Unit]
Description=Seal

[Service]
WorkingDirectory=%h/seal
ExecStart=%h/.bun/bin/bun src/main.ts
Restart=on-failure
# A print that is being sent to the printer is finished first.
TimeoutStopSec=3min

[Install]
WantedBy=default.target
```

```bash
systemctl --user enable --now seal
loginctl enable-linger   # also when nobody is signed in
journalctl --user -u seal
```

## Update

```bash
git pull
bun run setup            # asks for a new AppImage when the version of OrcaSlicer changed
systemctl --user restart seal
```

## Change between Docker and this

Both use `data/` and `.env` in the same way. Stop one before you start the other, they must not run at the same time.
