// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- reads the suite's own config; the slot it takes on import is skipped inside the run's
/** HEY-147: a test that waits on what nothing settles fails after the limit, instead of holding its run and its suite slot for as long as it lives. */
import assert from "node:assert/strict";
import { test } from "node:test";

test("HEY-147: the suite's config gives every test and hook 5 minutes", async () => {
  const { default: config } = await import("../../scripts/rstest/rstest.config.ts");
  assert.deepEqual([config.testTimeout, config.hookTimeout], [300_000, 300_000]);
});
