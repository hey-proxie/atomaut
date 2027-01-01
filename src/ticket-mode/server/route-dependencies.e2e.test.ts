/** HEY-497: the host read the board's MCP routes serve carries its pressure, the reviewer's limits and Claude's. It reads each service's state, so it starts programs. */
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { HostRead } from "../board-routes/host-route.types.ts";
import { mcpRoutes } from "../board-routes/mcp-routes.ts";
import { queueOf, statusText } from "../claude-limits/reading.test.support.ts";
import { LIMITS_FILE } from "../claude-limits/status-line.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { mcpDependenciesOf } from "./route-dependencies.ts";

const RESET = Date.parse("2026-12-27T14:00:00Z");
const PRESSURE = { unavailable: "no PSI", held: [], frozen: [] };

async function hostOf(dependencies: ReturnType<typeof dependenciesOf>): Promise<HostRead> {
  const [, host] = present(await mcpRoutes(dependencies, { method: "GET", path: "/api/host", body: {} }), "the reply of the host route");
  return host as HostRead;
}

/** The dependencies of a board with a jobserver, the atomic reviewer and one running run, whose state folder is `stateDirectory`. */
function dependenciesOf(stateDirectory: string) {
  return mcpDependenciesOf(boardIn(stateDirectory));
}

/** A board whose state folder is `stateDirectory`. */
function boardIn(stateDirectory: string): Parameters<typeof mcpDependenciesOf>[0] {
  const reviewer = { enabled: true, provider: "atomic", settings: {} };
  const queue = queueOf({ entries: [] } as unknown as Queue, ["T-1"]);
  const board = { pool: {}, deps: { pressure: () => PRESSURE, settings: { providers: { blocks: { reviewer } }, clones: {} } }, settings: { stateDir: stateDirectory }, paths: {}, store: { get: () => queue }, now: () => 0 };
  return board as unknown as Parameters<typeof mcpDependenciesOf>[0];
}

test("HEY-660: every request of a board reads its host through the one kept reader, so callers share a read and a late one has the last reading", () => {
  const board = boardIn(temporaryDirectory("host-reader-"));
  assert.equal(mcpDependenciesOf(board).host, mcpDependenciesOf(board).host);
  assert.notEqual(mcpDependenciesOf(board).host, dependenciesOf(temporaryDirectory("host-reader-")).host);
});

test("GET /api/host serves the pressure, Codex's limits and Claude's, and a file of Claude's that cannot be read costs only itself", async () => {
  const stateDirectory = temporaryDirectory("host-read-");
  const file = join(stateDirectory, "tickets", "T-1", LIMITS_FILE);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, statusText({ week: [7, RESET] }));
  const dependencies = dependenciesOf(stateDirectory);
  const host = await hostOf(dependencies);
  assert.equal(host.claudeLimits?.week?.usedPercent, 7);
  assert.deepEqual(host.pressure, PRESSURE);
  assert.ok(host.reviewLimits !== undefined);
  rmSync(file);
  mkdirSync(file);
  const without = await hostOf(dependencies);
  assert.equal("claudeLimits" in without, false);
  assert.deepEqual(without.pressure, PRESSURE);
});
