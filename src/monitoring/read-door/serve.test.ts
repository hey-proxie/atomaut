/** HEY-592: the door listens on a socket of this user's alone, and the install step can tell that it answers. */
import assert from "node:assert/strict";
import { existsSync, statSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { awaitDoor } from "./install/await-door.ts";
import { HOST_STORES, serveReadDoor, SOCKET_FILE } from "./serve.ts";

const opened: Server[] = [];
after(() => {
  for (const server of opened) server.close();
});

test("a leftover socket is replaced, the new one is mode 600 and answers, and a stop removes it", async () => {
  const directory = temporaryDirectory("rd-", "/tmp");
  const socket = join(directory, SOCKET_FILE);
  writeFileSync(socket, "left over");
  const server = await serveReadDoor({ directory, stores: HOST_STORES });
  opened.push(server);
  assert.ok(statSync(socket).isSocket());
  assert.equal(statSync(socket).mode & 0o777, 0o600);
  await awaitDoor(socket, 1000);
  await new Promise((resolve) => server.close(resolve));
  assert.ok(!existsSync(socket));
  await assert.rejects(awaitDoor(socket, 300), /did not answer/);
});

test("the probe asks on until a door that is still starting, with no socket left over, answers", async () => {
  const directory = temporaryDirectory("rd-", "/tmp");
  const waiting = awaitDoor(join(directory, SOCKET_FILE), 5000);
  await sleep(300);
  opened.push(await serveReadDoor({ directory, stores: HOST_STORES }));
  await assert.doesNotReject(waiting);
});

test("it asks this host's stores, and passes figures to the collector's write-only port", () => {
  assert.deepEqual(HOST_STORES, { logs: "http://127.0.0.1:9428", metrics: "http://127.0.0.1:8428", write: "http://127.0.0.1:8429" });
});
