/** HEY-487: a run of the board's own (the new-ticket run, a publish run) names no `TMPDIR` of its own, and is given its memory folder with the pane's. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { moduleSource } from "../../lib/source-reading/source-text-reads.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { startAgent } from "../pool-start/agent-pane-start.ts";

test("HEY-487: the pane of a run of the board's own names its memory folder", async () => {
  const memory = { base: temporaryDirectory("board-run-memory-"), preload: "/state/preload.cjs" };
  const made = poolFixture({ privateTmpBase: temporaryDirectory("board-run-tmp-"), memory });
  const folder = temporaryDirectory("board-run-folder-");
  await startAgent(newPoolContext(made.store, made.deps({})), { name: "writer-1", folder, dir: folder }, { env: {}, tail: [], what: "the new-ticket run" });
  const create = made.herdr.calls.find((commandArguments) => commandArguments.includes("create"))!;
  assert.ok(create.includes(`ATOMAUT_MEMORY_FOLDER=${join(memory.base, "run-t-writer-1")}`), create.join(" "));
  assert.ok(existsSync(join(memory.base, "run-t-writer-1")));
});

test("HEY-487: the board's instance makes the memory folders' place, gives it to its pool and holds its folders to their limits", () => {
  const instance = moduleSource("ticket-mode/server/instance.ts");
  assert.match(instance, /memoryPlaceOf\(\{ stateDir: settings\.stateDir, say: log \}\)/);
  assert.match(instance, /guardedBy\(settings, around, memory\?\.base\)/);
  assert.match(instance, /fleetCommand: settings\.fleetCommand, memory \}/);
  assert.match(instance, /load, memoryBase,/);
  assert.match(instance, /inputs\.memory === undefined \? \{\} : \{ memory: inputs\.memory \}/);
  assert.match(moduleSource("ticket-mode/server/pressure-guard.ts"), /memoryLimitsOf\(named\.memoryBase\)/);
  assert.match(moduleSource("ticket-mode/server/pressure-guard.ts"), /new MemoryLimits\(base, liveLimitSeams\(log\)\)/);
});
