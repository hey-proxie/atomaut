// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the `gh` here is a stub first on PATH of a spawned sweep; nothing reaches GitHub
/**
 * #3544, AS A REAL PROCESS: THE SWEEP OVER ONE OPEN PULL REQUEST WHOSE CLOSING ROW HAS AN OPEN `blocked-by` EDGE, with a stub `gh` answering from its arguments.
 *
 * Moved from `src/packaging/arm-refuses-open-blocker.test.ts` (A11-160, step 5). The sweep's DECISIONS are core's and its tests run on the fake code host; what a process shows
 * is that the real program reaches `gh` THROUGH THE GITHUB PLUGIN (it loads the host file's code host by `require`), asks the edges where the row lives and posts or does not post
 * the once-only comment, which only the plugin's own operations and a stub at the process boundary can show. It is the plugin's end-to-end test.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { casesFor, EDGES_3422, REPO, type Fixture } from "./arm-refuses-open-blocker.test.support.ts";
import { processSweep } from "./sweep-drive.test.support.ts";

const driveSweep = (fixture: Fixture) => processSweep(REPO, casesFor(fixture));

test("#3544 (1) sweep, as a process: #3507 over #3422's real edges is SKIPPED naming the blocker, nothing is merged, one comment is posted", () => {
  const out = driveSweep({ rows: { 3422: EDGES_3422 } });
  assert.equal(out.merged, false, out.said);
  assert.match(out.said, /SWEEP: #3507 SKIPPED -- closing row #3422 is blocked by open #3509/);
  assert.equal(out.status, 0, "a PR waiting on a row is not an arming failure, as a hold is not");
  assert.equal(out.commented.length, 1, out.said);
});
