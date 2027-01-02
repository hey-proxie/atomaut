import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { HcConnection } from "./hc-connection.ts";

test("a connection the other end resets fails the call waiting on it, and does not end the process", async (context) => {
  const folder = mkdtempSync(path.join(tmpdir(), "hc-rpc-"));
  const server = createServer({ pauseOnConnect: true });
  context.after(() => {
    server.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const socketPath = path.join(folder, "s");
  server.listen(socketPath);
  await once(server, "listening");
  const accepted = once(server, "connection");
  const connection = await HcConnection.open(socketPath);
  const [peer] = await accepted;
  const answer = connection.call("server.status");
  setImmediate(() => peer.destroy());
  await assert.rejects(answer, /the connection closed/);
});
