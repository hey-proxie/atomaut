/** HEY-487: a run of the board's own (the new-ticket run, a publish run) names no `TMPDIR` of its own, and is given its memory folder with the pane's. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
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
