/**
 * HEY-677: over real git, asking once for each commit gives the answers asking path by path gave.
 */
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { assertSameAnswers, landRemovals, MOVED, repository } from "./same-answers.test.support.ts";

test("HEY-677: removed and renamed files and folders, one put back and one never there read as path by path, and not one older than the claim", async () => {
  const root = temporaryDirectory("hey-677-");
  landRemovals(repository(root));
  await assertSameAnswers({ root }, MOVED);
  await assertSameAnswers({ root, since: Date.now() + 3_600_000, asked: ["gone.py", "old/"] }, []);
});
