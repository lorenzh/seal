# Upgrading Orca is its own change: see "Upgrading Orca" in docs/slicing.md.
ARG ORCA_VERSION=2.5.5

FROM ubuntu:24.04@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09 AS base
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git \
  && rm -rf /var/lib/apt/lists/*
COPY --from=oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app

FROM base AS orca
ARG ORCA_VERSION
ARG ORCA_SHA256=9b54233d2d9bea7f670a5a80db4b4c27c8368e9f07950832caf476ea811586d6
ADD --checksum=sha256:${ORCA_SHA256} --chmod=755 \
  https://github.com/OrcaSlicer/OrcaSlicer/releases/download/v${ORCA_VERSION}/OrcaSlicer_Linux_AppImage_Ubuntu2404_V${ORCA_VERSION}.AppImage \
  /tmp/orca.AppImage
# Unpacked at build time, because mounting an AppImage needs FUSE in the running container.
RUN cd /opt && /tmp/orca.AppImage --appimage-extract >/dev/null \
  && mv squashfs-root orca && chmod -R a+rX orca

FROM base AS profiles
ARG ORCA_VERSION
ARG ORCA_COMMIT=3c88cf761ea11187b6b7fb48b2e0dd85ddf8a49a
RUN git clone --quiet --depth 1 --filter=blob:none --sparse --branch "v${ORCA_VERSION}" \
    https://github.com/OrcaSlicer/OrcaSlicer.git /orca \
  && test "$(git -C /orca rev-parse HEAD)" = "${ORCA_COMMIT}" \
  && git -C /orca sparse-checkout set --no-cone '/resources/profiles/**/*.json'
COPY src/orca src/orca
COPY scripts scripts
RUN bun scripts/index-profiles.ts /orca/resources/profiles /system-profiles.json

FROM base AS dependencies
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS web
COPY --from=base /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY web ./
RUN NG_CLI_ANALYTICS=false bun run build
COPY scripts/compress-web.ts /tmp/
RUN bun /tmp/compress-web.ts dist/web/browser

FROM base AS runtime
# Orca links its GUI libraries even when it slices headless. It never opens a display.
RUN apt-get update && apt-get install -y --no-install-recommends \
    libegl1 libgl1 libglx0 libgstreamer-plugins-base1.0-0 libgstreamer1.0-0 \
    libgtk-3-0t64 libice6 libmspack0t64 libopengl0 libsecret-1-0 libsm6 libwayland-egl1 \
    libwayland-server0 libwebkit2gtk-4.1-0 \
  && rm -rf /var/lib/apt/lists/*
COPY --from=orca /opt/orca /opt/orca
COPY --from=profiles /system-profiles.json /opt/orca/system-profiles.json
ARG ORCA_VERSION
RUN echo "${ORCA_VERSION}" > /opt/orca/version
# `compose.yaml` decides who reaches the port of the container.
ENV ORCA_HOME=/opt/orca SEAL_DATA=/data SEAL_BIND=0.0.0.0
COPY scripts/export-calibration-models.ts /tmp/
RUN bun /tmp/export-calibration-models.ts /opt/orca /opt/orca/calibration && rm -rf /tmp/*
COPY --from=dependencies /app/node_modules node_modules
COPY package.json tsconfig.json ./
COPY src src

FROM runtime AS test
COPY bun.lock ./
RUN bun install --frozen-lockfile
COPY scripts scripts
COPY test test
USER ubuntu
CMD ["bun", "test"]

FROM runtime
COPY --from=web /web/dist/web/browser web/dist/web/browser
RUN install -d -o ubuntu -g ubuntu /data
USER ubuntu
VOLUME /data
EXPOSE 8765
ENTRYPOINT ["bun", "src/main.ts"]
