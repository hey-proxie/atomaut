/**
 * The two free ports an instance is started on.
 */

import { createServer } from "node:net";

import type { PortPair, PortPicker } from "./ports.types.ts";

export async function freePorts(): Promise<PortPair> {
  const port = await freePort();
  const uiPort = await portApartFrom(port);
  return { port, uiPort };
}

/** A port from `pick` that is not `taken`: a port just let go may be given out again, and the instance refuses a host file whose two ports are one. */
export async function portApartFrom(taken: number, pick: PortPicker = freePort): Promise<number> {
  const port = await pick();
  return port === taken ? portApartFrom(taken, pick) : port;
}

/** A free port on 127.0.0.1, found by binding port 0 and letting it go. */
function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer().once("error", fail).listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address !== null ? done(address.port) : fail(new Error("no port was bound"))));
    });
  });
}
