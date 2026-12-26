/** Test support: what `loop-load-start.test.ts` and its end-to-end file both use. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";

/** A port nothing listens on: bound, read, and let go. */
export async function deadPort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  server.close();
  await once(server, "close");
  assert.ok(typeof address === "object" && address !== null);
  return address.port;
}
