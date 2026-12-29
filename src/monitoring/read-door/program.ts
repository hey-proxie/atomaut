#!/usr/bin/env node
/** What `monitoring-door.service` runs: `node src/monitoring/read-door/program.ts <monitoring folder>`. */
import { defaultPlace } from "../place.ts";
import { HOST_STORES, serveReadDoor } from "./serve.ts";

process.umask(0o077);
const server = await serveReadDoor({ directory: process.argv[2] ?? defaultPlace().dir, stores: HOST_STORES });
// Closing removes the socket, so that the tunnel's next start goes past the door.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    server.close();
    server.closeAllConnections();
  });
}
