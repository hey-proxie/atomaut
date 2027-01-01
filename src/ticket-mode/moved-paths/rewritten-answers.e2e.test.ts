/**
 * HEY-677: over real git, answers kept of a branch that is then rewritten are read again.
 */
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { emptyHistory } from "./history.ts";
import { assertSameAnswers, landRemovals, MOVED, readTogether, repository } from "./same-answers.test.support.ts";

test("HEY-677: after a rewritten branch, a read that keeps its history answers as path by path", async () => {
  const root = temporaryDirectory("hey-677-");
  const made = repository(root);
  const history = emptyHistory();
  landRemovals(made);
  made.git("rm", "-q", "later.py");
  made.commit("remove more (#4)");
  await readTogether({ root, history });
  made.git("reset", "-q", "--hard", "HEAD~1");
  await assertSameAnswers({ root, history }, MOVED);
});
