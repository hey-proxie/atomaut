/**
 * Call `childProcess.spawnSync` through the module object, since the wrappers are put on it and a named import keeps the original.
 * The `startHealth` case runs in a process of its own, because `startHealth` puts its ledger on the process's `node:child_process` once.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

test("A11-365: startHealth serves the code host's count once the instance has a code host to ask, and none before", () => {
  const directory = temporaryDirectory("health-counting-");
  const probe = join(directory, "probe.mjs");
  writeFileSync(probe, [
    `const { startHealth } = await import(${JSON.stringify(new URL("health-route.ts", import.meta.url).href)});`,
    "const health = startHealth(\"probe\");",
    "const before = health.view().githubCalls;",
    "const { loopHolds } = health.view().measured;",
    "health.counting(() => ({ total: 7 }));",
    "process.stdout.write(JSON.stringify({ before, after: health.view().githubCalls, loopHolds }));",
    "",
  ].join("\n"));
  const run = spawnSync(process.execPath, [probe], { encoding: "utf8", timeout: 30_000 });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), { before: null, after: { total: 7 }, loopHolds: { lastHour: 0, longestMs: 0, longestIn: null } }, "HEY-490: startHealth watches its thread for holds");
});
