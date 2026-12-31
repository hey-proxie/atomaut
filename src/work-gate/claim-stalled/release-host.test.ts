/**
 * A release performed end to end over a recording host: the workspace, the decline, the comment, and the spawn of a respawn into a kept tree.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { declineRow } from "../../row-claim/claim-writes/claim-release-and-decline.ts";
import { spawnedPrompt } from "../../ticket-mode/seat-prompt/delivered-text.ts";
import { drainInForce, isReleaseLine } from "../../wake/release-line-and-seats/drain-and-cycle-count.ts";
import { BRANCH, NO_STATUS, NOOP_RECORD_GONE, RECORD, releaseBoard, WT } from "./claim-stalled-fixture.ts";


afterEach(() => forgetActivation());

test("#2470 (10) `decline --answer=<session>` releases to that session's `answer:` label, NOT to `ready`, and refuses to be a finding too", () => {
  const board = releaseBoard();
  const done = declineRow(2416, "worker-7", { run: board.run as never, fetchComments: () => RECORD, moveStatus: NO_STATUS as never,
    keepWorktree: true, answer: "product-manager", recordGone: NOOP_RECORD_GONE });
  assert.equal(done.declined, true);
  assert.deepEqual(board.edits()[0].added, ["answer:product-manager", "backlog"], "the row was `ready` before the claim, and is NOT returned to the pool: the work merged");
  const control = releaseBoard();
  declineRow(2416, "worker-7", { run: control.run as never, fetchComments: () => RECORD, moveStatus: NO_STATUS as never, keepWorktree: true,
    recordGone: NOOP_RECORD_GONE });
  assert.deepEqual(control.edits()[0].added, ["ready"], "CONTROL: the same release without --answer restores `ready`");
  const both = declineRow(2416, "worker-7", { run: releaseBoard().run as never, fetchComments: () => RECORD, blockedReason: "x", answer: "product-manager" });
  assert.equal(both.declined, false);
});

test("#2470 (5) a stall release on the ledger does NOT lift the #2324 drain: decided, and pinned", () => {
  const clean = { role: "a", row: 1, at: 1, clean: true, rows: [1], why: "closed" };
  const release = { role: "b", row: 2, at: 2, clean: false, rows: [2], why: "released", released: "stalled" as const };
  const failure = { role: "c", row: 3, at: 3, clean: false, rows: [3], why: "left work behind" };
  assert.equal(isReleaseLine(release), true);
  assert.equal(drainInForce([clean, release]), true, "the standing engineers do NOT resume claiming because one instance stalled");
  assert.equal(drainInForce([clean, failure]), false, "CONTROL: a real failed cycle DOES lift it, by the rule that always did");
  assert.equal(drainInForce([clean, failure, release]), false, "a release after a failure does not put the drain back either: the newest CYCLE decides");
  assert.equal(drainInForce([release]), true, "a ledger of only releases is a ledger where nothing has failed");
});

test("#2470 (7b) the prompt a respawn into a kept tree gets says the tree is NOT empty, and by whose work; a fresh spawn's prompt is unchanged", () => {
  const adopted = spawnedPrompt({ title: "t" }, { row: 2407, branch: BRANCH, worktree: WT, launchDir: "/x", adopted: { from: "worker-7", dirty: 3, unpushed: 2 } });
  assert.match(adopted, /THIS WORKTREE IS NOT EMPTY.*`worker-7`'s.*3 changed file\(s\) and 2 commit\(s\) that exist nowhere else/s);
  assert.match(adopted, /git log origin\/main\.\.HEAD/);
  const fresh = spawnedPrompt({ title: "t" }, { row: 2407, branch: BRANCH, worktree: WT, launchDir: "/x" });
  assert.equal(fresh.includes("NOT EMPTY"), false, "the control: without an adoption the sentence is not there");
  assert.equal(adopted.startsWith(fresh), true, "and it is an ADDITION to the ordinary prompt, not a replacement of it");
});
