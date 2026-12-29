/** The door on its Unix socket in the monitoring folder, and on no port. */
import { chmodSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";

import { INGEST_PORTS, RECEIVE_PORTS } from "../render.ts";
import { createReadDoor } from "./door.ts";
import type { DoorOptions } from "./door.types.ts";

export const SOCKET_FILE = "read-door.sock";

const LOOPBACK = (port: number): string => `http://127.0.0.1:${port}`;

/** The stores of this host, and the collector's write-only port for a shipper's figures. */
export const HOST_STORES = { logs: LOOPBACK(INGEST_PORTS.logs), metrics: LOOPBACK(INGEST_PORTS.metrics), write: LOOPBACK(RECEIVE_PORTS.metrics) };

/** The door of `options` listening on the socket in its folder, for this user alone. A socket left over from a door that was killed is removed first. */
export async function serveReadDoor(options: DoorOptions): Promise<Server> {
  const socket = join(options.directory, SOCKET_FILE);
  rmSync(socket, { force: true });
  const server = createReadDoor(options);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socket, resolve);
  });
  chmodSync(socket, 0o600);
  return server;
}
