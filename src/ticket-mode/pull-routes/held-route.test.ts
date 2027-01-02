import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { mcpRoutes } from "../board-routes/mcp-routes.ts";
import { heldPullsPath, writeHeld } from "../held-pulls/store.ts";
import { heldRoute } from "./held-route.ts";

const URL = "https://github.com/o/r/pull/1";

test("HEY-679: the route lists each pull request held now, and leaves out one whose hold ended", async () => {
  const stateDirectory = temporaryDirectory("held-route-");
  const held = { key: "A-1", since: 5, waits: "waits for a review of 564cac6", notice: "n" };
  writeHeld(stateDirectory, { [URL]: held, [`${URL}2`]: { ...held, endedAt: 9 } });
  const dependencies = { stateDir: stateDirectory } as unknown as Parameters<typeof mcpRoutes>[0];
  const [status, answer] = present(await mcpRoutes(dependencies, { method: "GET", path: "/api/pulls/held", body: {} }), "the answer of the held route");
  assert.equal(status, 200);
  assert.deepEqual(answer, { pulls: [{ url: URL, key: "A-1", since: 5, waits: held.waits }] });
});

test("HEY-679: no record is no held pull request, and one that cannot be read is a 503, never an empty list", async () => {
  const stateDirectory = temporaryDirectory("held-route-");
  assert.deepEqual(await heldRoute(stateDirectory), [200, { pulls: [] }]);
  mkdirSync(dirname(heldPullsPath(stateDirectory)), { recursive: true });
  writeFileSync(heldPullsPath(stateDirectory), "{");
  const [unreadable] = await heldRoute(stateDirectory);
  const [nowhere] = await heldRoute(undefined);
  assert.deepEqual([unreadable, nowhere], [503, 503]);
});
