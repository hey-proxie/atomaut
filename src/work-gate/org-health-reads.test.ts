/**
 * agent-org#1209: THE READS OF `orgHealthNow`'s readers are separated from their EFFECTS, with no behaviour change. Each reader that interleaved the two is split into a READ step
 * (returns data, performs no effect) and an EFFECT step (consumes that data, performs the effects, in the order the reader always did):
 *
 *   - the stale waits and the hold release  -- `liftableWaits` (read) then `applyHoldLifts` (release, log); `liftResolvedHolds` is the two in order;
 *   - the board truth audit and its post     -- `readBoardTruthAudit` (read: the closed rows, the merged pull requests, the herdr listing, the roadmaps, the epics)
 *     then `postBoardTruth` (effect: the day's table, and the prose findings' labels, inside `postDaysTable`); `boardTruthNow` is the two in order.
 *
 * THE WATCHED CODE HOST is the test's proof (A11-160, step 8: it was a recorded runner answering `gh` argument lists): a read step is run against the fake code host whose rows are watched (`watchedRows`), and it is held to
 * asking only READ operations of it and to leaving the world as it was (every row, comment and label). A read step that performs an effect is therefore caught twice: the operation is in `writes`, and the world changed.
 * The POSITIVE CONTROLS are a reader with an effect, which the watch catches, and the effect step itself, which the same watch catches, so the negatives are not passing because the watch never sees a write.
 *
 * Logging is NOT an effect for this file: the log lines are the same text in the same order before and after the split, and the tests say so where they check them.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";
import { watchedRows } from "../plugins/fakes/watched-rows.test.support.ts";
import { rows } from "../plugins/rows.ts";

afterEach(() => forgetActivation());

const HOUR_MS = 3_600_000;
const NOW = Date.parse("2026-10-03T16:00:00Z");
const ISO = (ms: number) => new Date(ms).toISOString();
const REPO = "a11ign/a11ign";

/** The operations of the code host's rows that WRITE (a comment, a label, a Discussion, a release): a read step may call none of them. */
const WRITES = new Set(["commentOnIssue", "addLabelToRowByApi", "addLabelToRow", "removeLabelFromRow", "setRowBody", "createDiscussion", "updateDiscussion", "createDraftRelease", "uploadReleaseAsset", "closeRowWithComment", "createRow"]);

/** The fake code host serving the project's tracker with the open row #4001 and the record row #928, watched: `calls` is every operation of its rows that was called, `writes` those that write, and `world()` the rows as they stand. */
function recorder() {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  host.rowsWorld.now = () => NOW;
  host.rowsWorld.rows.set(4001, fakeRow(host.rowsWorld, 4001, { title: "a row", labels: [] }));
  host.rowsWorld.rows.set(928, fakeRow(host.rowsWorld, 928, { title: "The record", labels: ["meta"], createdAt: ISO(NOW - 90 * HOUR_MS), updatedAt: ISO(NOW - 90 * HOUR_MS) }));
  const watched = watchedRows(host);
  substituteCodeHost(watched.host);
  return { calls: watched.calls, writes: () => watched.calls.filter((call) => WRITES.has(call.op)), world: () => JSON.stringify(host.rowsWorld.rows.values().toArray()), host: watched.host };
}

const noRunner = () => assert.fail("the code host's rows are asked, not a runner");
const readerWithEffect = () => { rows().commentOnIssue({ repo: REPO, issue: 4001, body: "a post", run: noRunner }); return {}; };

test("POSITIVE CONTROL: a reader that performs an effect is caught by the watched code host, and the operation is recorded", () => {
  const rec = recorder();
  const before = rec.world();
  readerWithEffect();
  assert.deepEqual(rec.writes().map((call) => [call.op, call.request.issue, call.request.body]), [["commentOnIssue", 4001, "a post"]]);
  assert.notEqual(rec.world(), before, "and the world changed");
});
