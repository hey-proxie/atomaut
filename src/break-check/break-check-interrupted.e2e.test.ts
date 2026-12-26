// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every run is of a made-up repository's own small runner; the only scopes ended are the ones these tests start
/** HEY-439: a Ctrl-C during a fault held in a scope leaves no scope listed */
import assert from "node:assert/strict";
import { test } from "node:test";
import { liveDependencies } from "../ticket-mode/jobserver/budget-host.ts";
import { appears, EMPTY, ENDLESS, failedScopesOf, repository, startedBreakCheck } from "./break-check.e2e.test.support.ts";
import { scopeProperties } from "./limited-run.ts";

const hasScopes = await liveDependencies().canScope(scopeProperties({ memoryBytes: 300 * 1024 * 1024, timeLimitMs: 60_000 }));

test("HEY-439: after a Ctrl-C no scope of its own is left listed", { skip: !hasScopes && "no systemd scope can be made here" }, async () => {
  const root = repository(EMPTY, ENDLESS);
  const child = startedBreakCheck(root);
  const exit = new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
  await appears(child);
  child.kill("SIGINT");
  assert.equal(await exit, 130);
  assert.deepEqual(await failedScopesOf(child.pid!), []);
});
