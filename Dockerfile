# Upgrading Orca is its own change: see "Upgrading Orca" in docs/slicing.md.
FROM ubuntu:24.04@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09 AS base

FROM base AS orca
ARG ORCA_VERSION=2.5.4
ARG ORCA_SHA256=aea86c5739040cec064a9e39b60ed3ac2eaa9e8955d2f5a72a2dc021cb91f594
ADD --checksum=sha256:${ORCA_SHA256} --chmod=755 \
  https://github.com/OrcaSlicer/OrcaSlicer/releases/download/v${ORCA_VERSION}/OrcaSlicer_Linux_AppImage_Ubuntu2404_V${ORCA_VERSION}.AppImage \
  /tmp/orca.AppImage
# Unpacked at build time, because mounting an AppImage needs FUSE in the running container.
RUN cd /opt && /tmp/orca.AppImage --appimage-extract >/dev/null \
  && mv squashfs-root orca && chmod -R a+rX orca

FROM base AS runtime
# Orca links its GUI libraries even when it slices headless. It never opens a display.
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates libegl1 libgl1 libglx0 libgstreamer-plugins-base1.0-0 libgstreamer1.0-0 \
    libgtk-3-0t64 libice6 libmspack0t64 libopengl0 libsecret-1-0 libsm6 libwayland-egl1 \
    libwayland-server0 libwebkit2gtk-4.1-0 \
  && rm -rf /var/lib/apt/lists/*
COPY --from=oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 /usr/local/bin/bun /usr/local/bin/bun
COPY --from=orca /opt/orca /opt/orca
ENV ORCA_HOME=/opt/orca SLICER_DATA=/data
WORKDIR /app
COPY package.json tsconfig.json ./
COPY src src

FROM runtime AS test
COPY test test
USER ubuntu
CMD ["bun", "test"]

FROM runtime
RUN install -d -o ubuntu -g ubuntu /data
USER ubuntu
VOLUME /data
ENTRYPOINT ["bun", "src/main.ts"]
