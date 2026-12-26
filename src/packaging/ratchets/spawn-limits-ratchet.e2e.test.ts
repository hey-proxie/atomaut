// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads JSON off disk and runs `git` in this checkout; nothing reaches `gh`, `herdr` or the network
/**
 * The real `spawn-limits.baseline.json` against its real base: it only shrinks. The other checks of the list are in `spawn-limits-ratchet.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { SPAWN_LIST_FILE } from "../../test-host/test-spawn-limit.ts";
import { ROOT } from "./shrinking-list-fixture.ts";
import { FIRST, growth, listedIn } from "./spawn-limits-ratchet.test.support.ts";

const listed = () => listedIn(ROOT);

test("ACCEPTANCE: the list only shrinks: no file is added or raised against its base, and it is never larger than the first one", (context) => {
  const { grown, judged } = growth(ROOT);
  context.diagnostic(`${SPAWN_LIST_FILE} judged ${judged}`);
  assert.deepEqual(grown, [], `${SPAWN_LIST_FILE} grew: start fewer programs instead of raising a number`);
  assert.ok(Object.keys(listed()).length <= FIRST.files, "more files than the first list");
  assert.ok(Object.values(listed()).reduce((sum, programs) => sum + programs, 0) <= FIRST.programs, "more programs than the first list allowed");
  if (process.env.GITHUB_ACTIONS === "true") assert.match(judged, /^against the base/);
});
