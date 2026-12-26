// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every run is of a made-up repository's own small runner; the only scopes ended are the ones these tests start
/** HEY-439: `break-check` stopped from outside, during a fault that never ends */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { appears, copiesLeft, EMPTY, ENDLESS, processesInCopies, repository, startedBreakCheck } from "./break-check.e2e.test.support.ts";

test("HEY-439: a stopped run leaves no copy and no process", async () => {
  const root = repository(EMPTY, ENDLESS);
  const child = startedBreakCheck(root);
  const exit = new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
  await appears(child);
  child.kill("SIGTERM");
  assert.equal(await exit, 130);
  if (process.platform === "linux") assert.deepEqual(processesInCopies(), []);
  assert.deepEqual(copiesLeft(), []);
  assert.equal(readFileSync(join(root, "src/loops.ts"), "utf8"), ENDLESS["src/loops.ts"]);
});
