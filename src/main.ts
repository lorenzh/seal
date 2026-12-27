import { openCore } from './core/core.ts';
import { createFetchHandler } from './http.ts';

const PORT = 8765;
const { ORCA_HOME, SLICER_DATA = 'data', SLICER_URL = `http://localhost:${PORT}` } = Bun.env;
if (!ORCA_HOME) throw new Error('ORCA_HOME is not set. Run this in the container');

const core = await openCore(ORCA_HOME, SLICER_DATA);
const server = Bun.serve({
  port: PORT,
  fetch: createFetchHandler(core, SLICER_URL),
  maxRequestBodySize: 512 * 1024 * 1024,
  // Longer than get_job waits for a running job.
  idleTimeout: 60,
});
console.log(`slicer-server listens on port ${server.port}, agents reach it at ${SLICER_URL}/mcp`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => process.exit(0));
