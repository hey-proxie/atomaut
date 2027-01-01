/**
 * A port of 127.0.0.1 for the tunnel's host tests (HEY-665). A port is closed as soon as it is read, so a later call can be answered the same one, and a test that expects a forward to be refused must not ask for one
 * the key permits.
 */
import { type AddressInfo, createServer } from "node:net";

import type { PickPort } from "./free-port-beside.test.support.types.ts";

/** A free port that is none of `taken`, which `pick` is asked for until it answers one. */
export async function freePortBeside(taken: readonly number[], pick: PickPort = freePort): Promise<number> {
  let port = await pick();
  while (taken.includes(port)) port = await pick();
  return port;
}

/** A port that was free a moment ago. */
function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
}
