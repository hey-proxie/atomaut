#!/usr/bin/env node
/**
 * What `monitoring-door.service` runs: `node src/monitoring/read-door/program.ts <monitoring folder>`. A stop closes the door, which removes its socket, so that the tunnel's next start goes past it.
 * @module
 */
import { defaultPlace } from "../place.ts";
import { HOST_STORES, serveReadDoor } from "./serve.ts";

process.umask(0o077);
const server = await serveReadDoor({ directory: process.argv[2] ?? defaultPlace().dir, stores: HOST_STORES });
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    server.close();
    server.closeAllConnections();
  });
}
