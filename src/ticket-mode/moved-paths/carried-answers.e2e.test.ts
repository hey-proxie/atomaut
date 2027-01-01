/**
 * HEY-677: over real git, answers carried to a commit the branch moved forward to are those of a read path by path.
 */
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { emptyHistory } from "./history.ts";
import { assertSameAnswers, landRemovals, MOVED, readTogether, repository } from "./same-answers.test.support.ts";

test("HEY-677: as the branch moves forward, a read that keeps its history answers as path by path", async () => {
  const root = temporaryDirectory("hey-677-");
  const made = repository(root);
  const history = emptyHistory();
  await readTogether({ root, history });
  landRemovals(made);
  await readTogether({ root, history });
  made.git("rm", "-q", "later.py");
  made.commit("remove more (#4)");
  await assertSameAnswers({ root, history, asked: [...MOVED, "later.py"] }, [...MOVED, "later.py"]);
});
