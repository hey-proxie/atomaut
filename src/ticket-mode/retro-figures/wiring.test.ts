// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the code host and the reviewer are injected; the pool is driven over fakes and its state is in a throwaway folder
/** HEY-440: the board writes the record from its pass and from a read notice, and serves the retro among its routes. */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { test } from "node:test";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { mcpRoutes } from "../board-routes/mcp-routes.ts";
import type { McpRouteDependencies } from "../board-routes/mcp-routes.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { runUnitName } from "../run-scope/scope.ts";
import type { BoardRead } from "../server/pressure-guard.types.ts";
import { runSeams } from "../server/pressure-guard.ts";
import { loadRetroRecord } from "./record.ts";

test("HEY-440: a pass of the pool writes the record, and a read notice told through the pressure watch's seams is in it", async () => {
  const made = poolFixture({ keys: ["NBF-1"] });
  mkdirSync(made.settings.stateDir, { recursive: true });
  const pool = made.restart({});
  await pool.tick();
  await pool.tick();
  runSeams((() => ({ pool })) as unknown as BoardRead).noticed(runUnitName("NBF-1"));
  const kinds = loadRetroRecord(made.settings.stateDir).events.map(({ kind }) => kind);
  assert.ok(kinds.includes("started"), kinds.join(" "));
  assert.equal(kinds.at(-1), "disk-search");
});

test("HEY-440: the board's routes serve the retro", async () => {
  const dependencies = { codeHost: {}, repositories: async () => [], now: () => Date.now(), stateDir: temporaryDirectory("retro-mcp-") } as unknown as McpRouteDependencies;
  const answer = await mcpRoutes(dependencies, { method: "GET", path: "/api/retro", body: {} });
  assert.equal(answer?.[0], 200);
});
