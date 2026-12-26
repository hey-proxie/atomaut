// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure functions, and a fake storage
import { test } from "node:test";
import assert from "node:assert/strict";
import { type ViewEntry } from "./view-types-and-filters.ts";
import { runActions, runStatus } from "./pull-status-and-notes.ts";
import { reasonOf } from "./run-reason.ts";
import { diffLines, learnsFrom, learnsLine, REPLANNING_LINE, STALE_PLAN_LINE, ticketChangeOf } from "./ticket-change.ts";
import { run, STEP_PR, READ, PLUGIN_PR } from "./view-entries-fixture.ts";

const queuedStep = (fields: Partial<ViewEntry> = {}): ViewEntry => ({ ticket: { key: "A11-160" }, phase: "queued", steps: [{ step: 1, of: 9, prs: [STEP_PR] }], ...fields });

const mergedRun = (fields: Partial<ViewEntry>): ViewEntry => run({ outcome: { kind: "ready-pr", prs: [{ url: STEP_PR }] }, pullStates: { [STEP_PR]: "merged" }, declared: READ, ...fields });
const mergedPartialRun = (fields: Partial<ViewEntry>): ViewEntry => run({ outcome: { kind: "ready-pr", prs: [{ url: STEP_PR }] }, pullStates: { [STEP_PR]: "merged" }, declared: READ, partial: "step 1 of 9: the board", trackerState: "completed", ...fields });

test("A11-168: a next-step run's line says step 1 of 9 merged; step 2 queued, and running once it started", () => {
  assert.deepEqual(reasonOf(queuedStep()), { line: "step 1 of 9 merged; step 2 queued", question: null });
  assert.equal(reasonOf(queuedStep({ phase: "running" })).line, "step 1 of 9 merged; step 2 running");
  assert.equal(reasonOf(queuedStep({ steps: [{ step: 1, of: 9, prs: [STEP_PR] }, { step: 2, of: 9, prs: [] }] })).line, "step 2 of 9 merged; step 3 queued", "the last merged step is the one named");
  assert.equal(reasonOf(queuedStep({ steps: undefined })).line, null, "a run that is no later step says nothing");
});

test("A11-168: a worker's own note on a running next step is not hidden by the step line", () => {
  assert.equal(reasonOf(queuedStep({ phase: "running", working: { reason: "the tests are still running" } })).line, "the tests are still running");
});

test("A11-168: a merged partial run the board did not queue a step for reads Needs you with the reason as its line, and the tracker's word on the ticket wins", () => {
  const stalled = mergedRun({ partial: "step 9 of 9: the docs" });
  assert.equal(runStatus(stalled), "needs-you");
  assert.equal(reasonOf(stalled).line, "Off the escalation list: Partial merged: step 9 of 9: the docs. It names step 9 of 9, the last, with Partial: the last step closes the ticket");
  assert.equal(reasonOf(mergedRun({ partial: "the docs" })).line, "Off the escalation list: Partial merged: the docs. It names no step, so nothing was queued: queue it to start what remains");
  assert.equal(reasonOf(mergedRun({ partial: "step 1 of 9", steps: [{ step: 1, of: 9, prs: [] }] })).line, "Off the escalation list: Partial merged: step 1 of 9. Step 1 is not after step 1: nothing was queued");
  const byPerson = mergedRun({ partial: "the docs", trackerState: "completed", completedBy: "person" });
  assert.deepEqual([runStatus(byPerson), reasonOf(byPerson).line], ["completed", "completed: a11ign/agent-org #1811 merged"], "a ticket a person completed is completed, and the card says what completed it (A11-178)");
  assert.equal(runStatus(mergedRun({})), "completed", "a pull request with no declaration completes the run as before");
  assert.equal(reasonOf(mergedRun({})).line, "completed: a11ign/agent-org #1811 merged");
});

test("A11-178: a ticket the tracker completed while the run's work was partial reads Needs you, with the declaration and why the board could not put it back, until a person is found to have completed it", () => {
  const early = mergedPartialRun({});
  assert.deepEqual([runStatus(early), reasonOf(early).line], ["needs-you", "Off the escalation list: Done in the tracker, but its last merged pull request declared Partial: step 1 of 9: the board; the board could not put it back (it has not been asked yet)"]);
  const refused = mergedPartialRun({ reopenFailure: "Linear answered 502: bad gateway" });
  assert.equal(reasonOf(refused).line, "Off the escalation list: Done in the tracker, but its last merged pull request declared Partial: step 1 of 9: the board; the board could not put it back (Linear answered 502: bad gateway)");
  assert.deepEqual([runStatus(mergedPartialRun({ completedBy: "person" })), runStatus(mergedPartialRun({ partial: undefined })), runStatus(mergedPartialRun({ trackerState: undefined }))], ["completed", "completed", "needs-you"],
    "a person's completion, a pull request with no declaration, and a ticket the tracker has not completed are each as they were");
  assert.ok(runActions(early).includes("dismiss"), "a person can still dismiss it");
});

test("A11-178: a later step whose own pull request is still open when the tracker completes the ticket reads Needs you, and a later step that has merged, or has no pull request of its own, reads Completed", () => {
  const laterStep = (fields: Partial<ViewEntry>): ViewEntry => run({ steps: [{ step: 1, of: 3, prs: [STEP_PR] }], outcome: { kind: "ready-pr", prs: [{ url: PLUGIN_PR }] }, pullStates: { [PLUGIN_PR]: "open" }, trackerState: "completed", ...fields });
  assert.deepEqual([runStatus(laterStep({})), reasonOf(laterStep({})).line], ["needs-you",
    "Off the escalation list: Done in the tracker, but step 2's pull request is not merged (a11ign/plugin #9); the board could not put it back (it has not been asked yet)"]);
  assert.equal(runStatus(laterStep({ pullStates: { [PLUGIN_PR]: "merged" } })), "completed", "the last step's own merge completing the ticket is the end of the plan");
  assert.equal(runStatus(laterStep({ completedBy: "person" })), "completed");
  assert.equal(runStatus(laterStep({ outcome: { kind: "done", reason: "nothing to build" } as never, pullStates: undefined })), "completed", "a step that ended with no pull request of its own has nothing the tracker completed early");
});

test("A11-168: a merged partial run is dismissed, not retried, and a closed unmerged one is still cancelled", () => {
  const stalled = run({ outcome: { kind: "ready-pr", prs: [{ url: STEP_PR }] }, pullStates: { [STEP_PR]: "merged" }, partial: "the docs" });
  assert.ok(runActions(stalled).includes("dismiss") && !runActions(stalled).includes("retry"));
  assert.equal(runStatus({ ...stalled, pullStates: { [STEP_PR]: "closed" } }), "cancelled");
});

const FROM_TEXT = "# Problem\n\nThe replay drops pages.\n\n## Done-when\n\n* it replays";

const TO_TEXT = "# Problem\n\nThe replay drops pages.\n\n## Done-when\n\n* it replays\n* it handles the cookie dialog";

const CHANGE = { at: Date.UTC(2026, 9, 21, 14, 5), from: FROM_TEXT, to: TO_TEXT };

/**
 * The time of day the board words, in the viewer's zone, as the line says it.
 * @param ms the time, in milliseconds since the epoch
 */
const clock = (ms: number): string => `${String(new Date(ms).getHours()).padStart(2, "0")}:${String(new Date(ms).getMinutes()).padStart(2, "0")}`;

test("A11-167: a queued run whose plan is stale says the ticket changed since the plan and that it re-plans first, with the change its What changed link opens", () => {
  const stale = run({ phase: "queued", ticketChange: CHANGE });
  assert.equal(reasonOf(stale).line, "ticket changed since plan, re-planning first");
  assert.equal(STALE_PLAN_LINE, "ticket changed since plan, re-planning first");
  assert.deepEqual(ticketChangeOf(stale), { line: STALE_PLAN_LINE, change: CHANGE });
});

test("A11-167: the run that plans again says it is planning because the ticket changed", () => {
  const replanning = run({ phase: "running", plan: { model: "opus", effort: "max" }, ticketChange: CHANGE });
  assert.equal(reasonOf(replanning).line, "planning (ticket changed)");
  assert.equal(REPLANNING_LINE, "planning (ticket changed)");
});

test("A11-167: a live run its ticket's change was sent to says when, at the time of day the change was sent, with the same change to open", () => {
  const sent = run({ phase: "running", ticketChanges: [{ ...CHANGE, at: CHANGE.at - 60_000 }, CHANGE] });
  assert.equal(reasonOf(sent).line, `ticket changed: sent to the worker at ${clock(CHANGE.at)}`);
  assert.deepEqual(ticketChangeOf(sent)?.change, CHANGE, "the latest change");
  assert.equal(reasonOf(run({ phase: "starting", ticketChanges: [CHANGE] })).line, `ticket changed: sent to the worker at ${clock(CHANGE.at)}`);
});

test("A11-167: a finished run, and a run its ticket never changed under, say nothing of a change", () => {
  assert.equal(ticketChangeOf(run({ phase: "finished", ticketChange: CHANGE, ticketChanges: [CHANGE] })), null, "its next round's brief carries the new text");
  assert.equal(ticketChangeOf(run({ phase: "running" })), null);
  assert.equal(ticketChangeOf(run({ phase: "queued" })), null);
});

test("A11-167: a queued dependent shows one line for the pull requests its planner learns from, in the order it learned them, each named by its blocker and number", () => {
  const learned = { "https://github.com/a11ign/announcement-emulator/pull/3": { key: "A11-165", number: 3, file: "/t/blockers/a.md" }, "https://github.com/a11ign/x/pull/9": { key: "A11-164", number: 9, file: "/t/blockers/b.md" } };
  const waiting = run({ phase: "queued", learned });
  assert.equal(learnsLine(waiting), "learns from A11-165 (#3 merged), A11-164 (#9 merged)");
  assert.deepEqual(learnsFrom(waiting), [{ text: "A11-165 (#3 merged)", url: "https://github.com/a11ign/announcement-emulator/pull/3" }, { text: "A11-164 (#9 merged)", url: "https://github.com/a11ign/x/pull/9" }]);
  assert.equal(learnsLine(run({ phase: "queued" })), null);
  assert.equal(learnsLine(run({ phase: "running", learned })), null, "a run that has started has been briefed");
});

test("A11-167: What changed shows the old description struck and the new added, and the lines both share as they are", () => {
  assert.deepEqual(diffLines(FROM_TEXT, TO_TEXT), [
    ...FROM_TEXT.split("\n").map((text) => ({ kind: "same", text })),
    { kind: "added", text: "* it handles the cookie dialog" },
  ]);
  assert.deepEqual(diffLines("a\nb\nc", "a\nB\nc"), [{ kind: "same", text: "a" }, { kind: "removed", text: "b" }, { kind: "added", text: "B" }, { kind: "same", text: "c" }]);
  assert.deepEqual(diffLines("a\r\nb  ", "a\nb"), [{ kind: "same", text: "a" }, { kind: "same", text: "b" }], "line ends and trailing space are not edits");
  assert.deepEqual(diffLines("gone", "new"), [{ kind: "removed", text: "gone" }, { kind: "added", text: "new" }]);
  assert.deepEqual(diffLines("", ""), [{ kind: "same", text: "" }]);
});
