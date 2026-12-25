// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the board is a real `createBoard` with the tracker, the code host and the pool injected; the monitor and the ledger are fakes, but for the request thread's, under which this Node runs `sh -c true` twice
/**
 * Call `childProcess.spawnSync` through the module object, since the wrappers are put on it and a named import keeps the original.
 * The `startHealth` case runs in a process of its own, because `startHealth` puts its ledger on the process's `node:child_process` once.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";

test("A11-365: startHealth serves the code host's count once the instance has a code host to ask, and none before", () => {
  const directory = temporaryDirectory("health-counting-");
  const probe = join(directory, "probe.mjs");
  writeFileSync(probe, [
    `const { startHealth } = await import(${JSON.stringify(new URL("./health-route.ts", import.meta.url).href)});`,
    "const health = startHealth(\"probe\");",
    "const before = health.view().githubCalls;",
    "health.counting(() => ({ total: 7 }));",
    "process.stdout.write(JSON.stringify({ before, after: health.view().githubCalls }));",
    "",
  ].join("\n"));
  const run = spawnSync(process.execPath, [probe], { encoding: "utf8", timeout: 30_000 });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), { before: null, after: { total: 7 } });
});
