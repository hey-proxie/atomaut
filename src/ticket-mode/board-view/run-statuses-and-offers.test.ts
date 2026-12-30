import assert from "node:assert/strict";
import { test } from "node:test";

import { isCompletedWithPartialOpen } from "./pull-requests/pull-settled.ts";
import { batchChoice, batchNote, batchOverride, isDefaultBatch, queueLabel, workersLabel } from "./pull-status-and-notes/pick-and-queue-labels.ts";
import { runActions } from "./pull-status-and-notes/run-actions.ts";
import { runsShown, statusCounts } from "./pull-status-and-notes/shown-status.ts";
import { runStatus, waitsOn } from "./pull-status-and-notes/status-and-holds.ts";
import { blocker, GREEN_HEAD, run } from "./view-entries-fixture.ts";
import { RUN_STATUSES, type ViewEntry } from "./view-types-and-filters.ts";

const phaseRun = (phase: string, fields: Partial<ViewEntry> = {}): ViewEntry => ({ ticket: { key: "NBF-1" }, phase, ...fields });


test("a live run is queued, in progress, or needs you while it waits on a person", () => {
  assert.equal(runStatus(run({ phase: "queued" })), "queued");
  assert.equal(runStatus(run({ phase: "starting" })), "working");
  assert.equal(runStatus(run({ phase: "running" })), "working");
  assert.equal(runStatus(run({ phase: "running", waiting: true })), "needs-you");
});

test("a finished run's outcome decides its status until the tracker settles the ticket", () => {
  assert.equal(runStatus(run({ outcome: { kind: "draft-pr" } })), "awaiting-review");
  for (const kind of ["needs-human", "wrong-repo", "no-outcome"]) assert.equal(runStatus(run({ outcome: { kind } })), "needs-you", kind);
  assert.equal(runStatus(run({ outcome: { kind: "crashed" } })), "failed");
  assert.equal(runStatus(run({ outcome: { kind: "stopped" } })), "cancelled");
  assert.equal(runStatus(run({ outcome: { kind: "draft-pr" }, trackerState: "started" })), "awaiting-review", "a ticket still open in the tracker");
});

test("a run that opened pull requests is settled by them once each has merged or closed, even while its ticket is in progress", () => {
  const prs = [{ url: "https://github.com/o/a/pull/1" }, { url: "https://github.com/o/b/pull/2" }];
  const settled = (states: Record<string, string>, trackerState = "started") => runStatus(run({ outcome: { kind: "draft-pr", prs }, pullStates: states, trackerState }));
  const [pullInA, pullInB] = prs.map(({ url }) => url);
  assert.equal(settled({ [pullInA]: "merged", [pullInB]: "merged" }), "completed");
  assert.equal(settled({ [pullInA]: "merged", [pullInB]: "open" }), "awaiting-review", "one still open");
  assert.equal(settled({ [pullInA]: "merged" }), "awaiting-review", "one the tracker has not reported");
  assert.equal(settled({ [pullInA]: "merged", [pullInB]: "closed" }), "completed", "some of the work landed");
  assert.equal(settled({ [pullInA]: "closed", [pullInB]: "closed" }), "cancelled", "none of it landed");
  assert.equal(settled({ [pullInA]: "merged", [pullInB]: "merged" }, "canceled"), "cancelled", "the tracker's word still wins");
  assert.equal(runStatus(run({ outcome: { kind: "draft-pr", prs: [] }, pullStates: {} })), "awaiting-review", "a run with no pull requests is not settled by them");
});

test("the tracker's word wins once it settles the ticket: completed once its pull requests merged, cancelled once it was canceled", () => {
  assert.equal(runStatus(run({ outcome: { kind: "draft-pr" }, trackerState: "completed" })), "completed");
  assert.equal(runStatus(run({ outcome: { kind: "needs-human" }, trackerState: "completed" })), "completed", "a person finished it by hand");
  assert.equal(runStatus(run({ outcome: { kind: "draft-pr" }, trackerState: "canceled" })), "cancelled");
  assert.equal(runStatus(run({ outcome: { kind: "draft-pr" }, trackerState: "duplicate" })), "cancelled");
  assert.equal(runStatus(run({ phase: "running", trackerState: "completed" })), "working", "a live run is not settled by a stale reading");
});

test("every status is counted, a status with no runs at zero, and the filters list them in order", () => {
  const counts = statusCounts([run({ phase: "queued" }), run({ phase: "queued" }), run({ outcome: { kind: "crashed" } })]);
  assert.equal(counts.get("queued"), 2);
  assert.equal(counts.get("failed"), 1);
  assert.equal(counts.get("completed"), 0);
  assert.deepEqual(RUN_STATUSES.map(({ status }) => status), ["needs-you", "talking", "working", "waiting", "planning", "reviewing", "blocked", "queued", "awaiting-review", "not-merging", "ready-to-merge", "publishing", "published", "checked", "completed", "failed", "cancelled"]);
});

test("a queued run is blocked until each ticket that blocks it is done in the tracker, or completed as a run on the queue", () => {
  const merged = "https://github.com/x/y/pull/1";
  const waiting = run({ ticket: { key: "APP-1" }, phase: "queued", blockers: [blocker("LIB-1", "started", "In Review"), blocker("LIB-2", "completed", "Done")] });
  const library1 = run({ ticket: { key: "LIB-1" }, outcome: { kind: "draft-pr", prs: [{ url: merged }] }, pullStates: { [merged]: "open" } });
  assert.deepEqual(waitsOn(waiting, [waiting, library1]), [blocker("LIB-1", "started", "In Review")], "LIB-2 is done in the tracker; LIB-1's pull request is open");
  assert.equal(runStatus(waiting, [waiting, library1]), "blocked");
  const library1Merged = { ...library1, pullStates: { [merged]: "merged" } };
  assert.deepEqual(waitsOn(waiting, [waiting, library1Merged]), [], "its run on the queue merged, though the tracker still has it in review");
  assert.equal(runStatus(waiting, [waiting, library1Merged]), "queued");
  assert.deepEqual(waitsOn(waiting, [waiting]), [blocker("LIB-1", "started", "In Review")], "off the queue, only the tracker's word lets it go");
  assert.equal(runStatus(run({ phase: "queued" })), "queued", "a run with no blockers, or none read yet, is queued");
});

test("A11-497: a canceled or duplicate blocker holds nothing, and the run is counted as queued, not blocked", () => {
  const waiting = run({ ticket: { key: "APP-1" }, phase: "queued", blockers: [blocker("LIB-1", "canceled", "Canceled"), blocker("LIB-2", "duplicate", "Duplicate")] });
  assert.deepEqual(waitsOn(waiting, [waiting]), [], "the work it waited on will never finish, so nothing is worth waiting for");
  const merged = "https://github.com/x/y/pull/2";
  const library = run({ ticket: { key: "LIB-3" }, outcome: { kind: "draft-pr", prs: [{ url: merged }] }, pullStates: { [merged]: "merged" } });
  const released = run({ ticket: { key: "APP-2" }, phase: "queued", blockers: [blocker("LIB-3", "started", "In Review")] });
  const held = run({ ticket: { key: "APP-3" }, phase: "queued", blockers: [blocker("LIB-1", "canceled", "Canceled"), blocker("LIB-4", "started", "In Progress")] });
  const counts = statusCounts([waiting, released, library, held]);
  assert.deepEqual([counts.get("blocked"), counts.get("queued")], [1, 2], "APP-1's blockers will never finish and APP-2's merged, so both count as queued; APP-3 still waits on LIB-4");
  assert.deepEqual(runsShown([waiting, held], "blocked").map((entry) => entry.ticket.key), ["APP-3"]);
});

test("runs are listed most recently active first, and a filter keeps only its status", () => {
  const entries = [
    run({ ticket: { key: "OLD" }, phase: "queued", queuedAt: 1 }),
    run({ ticket: { key: "DONE" }, outcome: { kind: "draft-pr" }, queuedAt: 2, startedAt: 3, finishedAt: 9 }),
    run({ ticket: { key: "LIVE" }, phase: "running", queuedAt: 4, startedAt: 5 }),
  ];
  assert.deepEqual(runsShown(entries, null).map((entry) => entry.ticket.key), ["DONE", "LIVE", "OLD"]);
  assert.deepEqual(runsShown(entries, "queued").map((entry) => entry.ticket.key), ["OLD"]);
});

test("a batch runs on the default with the parts chosen for it in place, and keeps only the parts that differ from the default", () => {
  const defaults = { model: "sonnet", effort: "high" };
  assert.deepEqual(batchChoice(defaults, {}), defaults);
  assert.deepEqual(batchChoice(defaults, { model: "opus" }), { model: "opus", effort: "high" });
  assert.deepEqual(batchOverride(defaults, { model: "opus", effort: "high" }), { model: "opus" });
  assert.deepEqual(batchOverride(defaults, { model: "sonnet", effort: "high" }), {}, "a batch chosen back to the default is the default again");
  assert.deepEqual(batchOverride({ model: "opus", effort: "high" }, { model: "opus", effort: "max" }), { effort: "max" }, "a default that catches up drops that part");
});

test("the Pick footer says whether a batch runs on the default, and names the default when it does not", () => {
  const defaults = { model: "sonnet", effort: "high" };
  assert.equal(isDefaultBatch({}), true);
  assert.equal(isDefaultBatch({ effort: "max" }), false);
  assert.equal(batchNote(defaults, {}), "The default");
  assert.equal(batchNote(defaults, { effort: "max" }), "These tickets only. The default is sonnet at high effort");
});

test("the Queue button says what it will do", () => {
  assert.equal(workersLabel(1), "Up to 1 worker at once");
  assert.equal(workersLabel(3), "Up to 3 workers at once");
  assert.equal(queueLabel(0), "Select tickets to queue");
  assert.equal(queueLabel(1), "Queue 1 ticket");
  assert.equal(queueLabel(3), "Queue 3 tickets");
  assert.equal(queueLabel(3, 2), "Queue 3 tickets, planning 2 first");
  assert.equal(queueLabel(3, 3), "Queue 3 tickets, planning all first");
  assert.equal(queueLabel(1, 1), "Queue 1 ticket, planning it first");
});

test("a run offers what its state allows: Remove queued, Stop live, Close parked, Retry once closed, Approve for open pull requests, Dismiss once finished", () => {
  const handedBack = { outcome: { kind: "needs-human" } };
  assert.deepEqual(runActions(phaseRun("queued")), ["remove"]);
  assert.deepEqual(runActions(phaseRun("starting")), ["stop"]);
  assert.deepEqual(runActions(phaseRun("running", { workspace: "w1", pane: "w1:p1" })), ["stop"]);
  assert.deepEqual(runActions(phaseRun("finished", { ...handedBack, workspace: "w1", pane: "w1:p1" })), ["close", "dismiss"], "its workspace is still open, so no retry yet");
  assert.deepEqual(runActions(phaseRun("finished", handedBack)), ["retry", "talk", "dismiss"]);
  const open = "https://github.com/x/y/pull/1";
  const draft = { outcome: { kind: "draft-pr", prs: [{ url: open }] }, pullStates: { [open]: "open" } };
  assert.deepEqual(runActions(phaseRun("finished", draft)), ["approve", "talk", "dismiss"], "a draft pull request is the result: it is approved, not retried");
  assert.deepEqual(runActions(phaseRun("finished", { ...draft, outcome: { kind: "reviewed", prs: [{ url: open }] } })), ["respond", "talk", "dismiss"], "a reviewed one answers its feedback: its pull requests are ready already");
  assert.deepEqual(runActions(phaseRun("finished", { ...draft, pullStates: { [open]: "merged" } })), ["dismiss"], "merged pull requests are done");
  assert.deepEqual(runActions(phaseRun("finished", { ...draft, trackerState: "canceled" })), ["dismiss"], "a canceled ticket is done");
  assert.deepEqual(runActions(phaseRun("finished", { outcome: { kind: "crashed" }, trackerState: "completed" })), ["dismiss"], "a completed ticket is done");
});

test("a review run shows as Reviewing while it works, and its reviewed pull requests as Ready to merge until they merge", () => {
  const url = "https://github.com/x/y/pull/1";
  const review = [{ url }];
  assert.equal(runStatus(run({ phase: "running", review })), "reviewing");
  assert.equal(runStatus(run({ phase: "running", review, waiting: true })), "needs-you", "a dialog still needs the person");
  const reviewed = run({ outcome: { kind: "reviewed", prs: review }, pullStates: { [url]: "open" }, pullHeads: { [url]: GREEN_HEAD } });
  assert.equal(runStatus(reviewed), "ready-to-merge");
  assert.equal(runStatus({ ...reviewed, pullStates: { [url]: "merged" } }), "completed");
});

test("HEY-206: a partial run with a pull request open offers Respond although its ticket is completed, whoever completed it, and not when it is canceled, merged or on drafts", () => {
  const url = "https://github.com/a11ign/agent-org/pull/145";
  const partial = { outcome: { kind: "ready-pr", prs: [{ url }] }, partial: "step 2 of 3", pullStates: { [url]: "open" }, trackerState: "completed" };
  const offers = (fields: Record<string, unknown>) => runActions(phaseRun("finished", { ...partial, ...fields })).includes("respond");
  assert.deepEqual([offers({}), offers({ completedBy: "person" }), offers({ workspace: "w1", pane: "w1:p1" })], [true, true, true]);
  assert.deepEqual([offers({ trackerState: "canceled" }), offers({ trackerState: "duplicate" }), offers({ pullStates: { [url]: "merged" } }), offers({ partial: undefined }), offers({ outcome: { kind: "draft-pr", prs: [{ url }] } })],
    [false, false, false, false, false]);
});

test("HEY-206: only a finished run with a pull request open counts as a completed partial one still open", () => {
  const url = "https://github.com/a11ign/agent-org/pull/145";
  const fields = { outcome: { kind: "ready-pr", prs: [{ url }] }, partial: "step 2 of 3", pullStates: { [url]: "open" }, trackerState: "completed" };
  assert.deepEqual([isCompletedWithPartialOpen(phaseRun("finished", fields)), isCompletedWithPartialOpen(phaseRun("running", fields)), isCompletedWithPartialOpen(phaseRun("finished", { ...fields, pullStates: { [url]: "merged" } }))],
    [true, false, false]);
});
