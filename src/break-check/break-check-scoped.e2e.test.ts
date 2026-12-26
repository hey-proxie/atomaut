// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every run is of a made-up repository's own small runner; the only scopes ended are the ones these tests start
/** HEY-439: faults that never end, each stopped by the limit of its own scope */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { liveDependencies } from "../ticket-mode/jobserver/budget-host.ts";
import { appears, assertBothStopped, EMPTY, ENDLESS, failedScopesOf, repository, startedBreakCheck } from "./break-check.e2e.test.support.ts";
import { scopeProperties } from "./limited-run.ts";

const hasScopes = await liveDependencies().canScope(scopeProperties({ memoryBytes: 300 * 1024 * 1024, timeLimitMs: 60_000 }));

test("HEY-439: the same two faults are stopped by their scopes", { skip: !hasScopes && "no systemd scope can be made here" }, async () => {
  const report = await assertBothStopped(repository(EMPTY, ENDLESS), liveDependencies().canScope);
  assert.doesNotMatch(report, /No systemd scope/);
  assert.deepEqual(await failedScopesOf(process.pid), [], "a scope its limit ended is not left listed");
});

test("HEY-439: after a Ctrl-C no scope of its own is left listed", { skip: !hasScopes && "no systemd scope can be made here" }, async () => {
  const root = repository(EMPTY, ENDLESS);
  const mark = join(root, "..", `${root.split("/").at(-1)}.pid`);
  const child = startedBreakCheck(root, mark);
  const exit = new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
  await appears(mark, child);
  child.kill("SIGINT");
  assert.equal(await exit, 130);
  assert.deepEqual(await failedScopesOf(child.pid!), []);
  rmSync(mark);
});
