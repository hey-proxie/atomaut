/**
 * Split out of `src/ticket-mode/board-view.test.ts` (part 4) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import { type ViewEntry } from "./board-view/view-types-and-filters.ts";
import { footprintOf, overlapWait } from "./board-view/overlap-hold.ts";
import {
  runActions, runStatus, waitsOn, waitNote, releasedNote,
} from "./board-view/pull-status-and-notes.ts";
import { sharedRunNote, terminalTab } from "./board-view/run-terminal.ts";
import { publishingOffLine } from "./board-view/publishing-off.ts";
import { checkNote, reasonOf } from "./board-view/run-reason.ts";
import {
  diffLines, learnsFrom, learnsLine, REPLANNING_LINE, STALE_PLAN_LINE, ticketChangeOf,
} from "./board-view/ticket-change.ts";
import { afterMergeChecks, ticketChecks } from "./board-view.ts";
import {
  closeCheck, decideFollowUp, emptyChecks, seedChecks, type ChecksFile,
} from "./after-merge/checks.ts";
import {
  AWAITING_PERSON_LINE, reviewerBanner, REVIEWER_OFF_BANNER, REVIEWER_OFF_LINE,
} from "./board-view/pull-review-state.ts";

import {
  A183, ATOMAUT_PR, CHANGE, CONTROL_PULL, FLEET_PULL, FROM_TEXT, GREEN_HEAD, OPEN_PR, PLAN_PATHS,
  PLUGIN_PR, READ, STEP_3_FILES, STEP_PR, STEP_PULL, TO_TEXT, behind183, blockerRun, clock,
  holderOf, pulled, queuedStep, run, shipped, stepThree, waitingOn, withOpenPull,
} from "./board-view.test.support.ts";

test("A11-206: no live run and every pull request merged and read as complete: released even with the ticket In Progress (A11-154 stays)", () => {
  const dependent = behind183();
  assert.deepEqual(waitsOn(dependent, [dependent]), [], "a blocker the board holds no run for");
  assert.equal(runStatus(dependent, [dependent]), "queued");
  assert.equal(waitNote(dependent, [dependent]), null);
  const ended = blockerRun({ phase: "finished", outcome: { kind: "ready-pr", prs: [{ url: FLEET_PULL }] }, pullStates: { [FLEET_PULL]: "merged" } });
  assert.deepEqual(waitsOn(dependent, [dependent, ended]), [], "a blocker whose finished run is Completed");
  const refs = blockerRun({ phase: "finished", outcome: { kind: "needs-human", reason: "x" }, pullStates: {} });
  assert.deepEqual(waitsOn(dependent, [dependent, refs]), [], "a finished run that is not parked and whose ticket the tracker left In Progress holds nothing, as before");
  const withOpen = behind183({}, { ...A183, pulls: { [FLEET_PULL]: "merged", [CONTROL_PULL]: "open" }, branch: undefined });
  assert.equal(waitsOn(withOpen, [withOpen]).length, 1, "one pull request still open holds it");
});

test("A11-206: a blocker whose merged pull request is not read yet holds the run, and says so", () => {
  const unread = behind183({ blockersDeclared: undefined });
  assert.deepEqual(waitsOn(unread, [unread]).map((b) => b.key), ["A11-183"]);
  assert.equal(waitNote(unread, [unread]), "Waits for A11-183 (its merged pull requests are not read yet)");
  const oneRead = behind183({}, { ...A183, pulls: { [FLEET_PULL]: "merged", [CONTROL_PULL]: "merged" } });
  assert.equal(waitNote(oneRead, [oneRead]), "Waits for A11-183 (its merged pull requests are not read yet)", "every merged pull request has to be read");
  const done = behind183({ blockersDeclared: undefined }, { ...A183, state: "completed" });
  assert.deepEqual(waitsOn(done, [done]), [], "a Done blocker needs no read");
  const ended = blockerRun({ phase: "finished", outcome: { kind: "ready-pr", prs: [{ url: FLEET_PULL }] }, pullStates: { [FLEET_PULL]: "merged" } });
  assert.deepEqual(waitsOn(unread, [unread, ended]), [], "and a blocker whose own run is Completed needs none either");
});

test("A11-206: Done releases a blocker that has a live run, and one whose merged pull request declared Partial:", () => {
  const done = behind183({ blockersDeclared: { [FLEET_PULL]: { kind: "partial", remains: "step 1 of 2" } } }, { ...A183, state: "completed" });
  assert.deepEqual(waitsOn(done, [done, blockerRun({ phase: "running" })]), [], "Done with a live run on the queue");
  assert.deepEqual(waitsOn(done, [done]), [], "Done with a partial declaration");
  for (const state of ["canceled", "duplicate"]) {
    const gone = behind183({}, { ...A183, state });
    assert.deepEqual(waitsOn(gone, [gone, blockerRun({ phase: "running" })]), [], `a ${state} blocker lets go, with a live run too: the tracker's word that it will never finish wins (A11-497)`);
    assert.equal(waitNote(gone, [gone, blockerRun({ phase: "running" })]), null);
    assert.equal(releasedNote(gone), `Not waiting on A11-183: it was ${state === "canceled" ? "canceled" : "marked a duplicate"}, so it will never finish`);
  }
});

test("A11-154: Respond is offered on every finished run with an open pull request, whatever its outcome, and on no other", () => {
  for (const outcome of [
    { kind: "needs-human", reason: "which colour?" }, { kind: "crashed", reason: "herdr found no agent" }, { kind: "no-outcome" }, { kind: "wrong-repo", where: "a11ign/control" },
    { kind: "ready-pr", prs: [OPEN_PR] }, { kind: "reviewed", prs: [OPEN_PR] },
  ] as const) {
    const entry = withOpenPull({ outcome: outcome as ViewEntry["outcome"] });
    assert.ok(runActions(entry).includes("respond"), `${outcome.kind} with a pull request open`);
    assert.equal(runActions(entry)[0], "respond", `${outcome.kind}: first among the actions`);
  }
  const crashed = withOpenPull({ outcome: { kind: "crashed", reason: "x" } });
  assert.deepEqual(runActions(crashed), ["respond", "retry", "talk", "dismiss"], "Retry stays beside it for a run that did not end well");
  const parked = withOpenPull({ workspace: "w1", pane: "w1:p1", outcome: { kind: "needs-human", reason: "which colour?" } });
  assert.deepEqual(runActions(parked), ["close", "respond", "dismiss"], "a parked run offers it too: Respond closes the workspace first");
  const draft = withOpenPull({ outcome: { kind: "draft-pr", prs: [OPEN_PR] } });
  assert.deepEqual(runActions(draft), ["approve", "talk", "dismiss"], "a draft keeps its Approve, which is how Respond acts on it");
  assert.ok(!runActions(run({ outcome: { kind: "needs-human", reason: "x" } })).includes("respond"), "no pull request, nothing to respond to");
  for (const outcome of [{ kind: "checked", reason: "nothing to do" }, { kind: "stopped" }] as const) {
    assert.ok(!runActions(withOpenPull({ outcome })).includes("respond"), `${outcome.kind}: nothing for a worker to answer`);
  }
  const merged = run({ pullStates: { [OPEN_PR.url]: "merged" }, review: [OPEN_PR], outcome: { kind: "needs-human", reason: "x" } });
  assert.ok(!runActions(merged).includes("respond"), "a merged pull request is not open");
  for (const trackerState of ["completed", "canceled"]) {
    const settled = withOpenPull({ trackerState, outcome: { kind: "needs-human", reason: "x" } });
    assert.ok(!runActions(settled).includes("respond"), `the tracker ${trackerState} the ticket`);
  }
});

test("A11-154: a run the board handed back reads Needs you whatever its outcome ended on, and one it did not stays as its outcome says", () => {
  const handed = "The pull requests keep getting feedback: the board answered 3 rounds on its own and stopped. Respond to review starts another.";
  for (const outcome of [{ kind: "ready-pr", prs: [OPEN_PR] }, { kind: "reviewed", prs: [OPEN_PR] }, { kind: "needs-human", reason: "x" }, { kind: "crashed", reason: "x" }] as const) {
    assert.equal(runStatus(withOpenPull({ outcome: outcome as ViewEntry["outcome"], handedBack: handed })), "needs-you", `${outcome.kind}, handed back`);
    assert.ok(runActions(withOpenPull({ outcome: outcome as ViewEntry["outcome"], handedBack: handed })).includes("respond"), `${outcome.kind}: Respond starts another round`);
  }
  assert.equal(runStatus(withOpenPull({ outcome: { kind: "ready-pr", prs: [OPEN_PR] } })), "awaiting-review", "a ready run not handed back still awaits its review");
  assert.equal(runStatus(withOpenPull({ outcome: { kind: "reviewed", prs: [OPEN_PR] }, handedBack: undefined, pullHeads: { [OPEN_PR.url]: GREEN_HEAD } })), "ready-to-merge");
  assert.equal(runStatus(run({ pullStates: { [OPEN_PR.url]: "merged" }, outcome: { kind: "reviewed", prs: [OPEN_PR] }, handedBack: handed })), "completed", "a merge settles it, handed back or not");
  assert.equal(runStatus(withOpenPull({ trackerState: "completed", outcome: { kind: "reviewed", prs: [OPEN_PR] }, handedBack: handed })), "completed", "and so does the tracker");
});

test("A11-154: a queued round held back by a working Talk session is Blocked with its wait note, offers no Start anyway, and the line for rerun checks names them", () => {
  const waitingRound = run({ phase: "queued", review: [OPEN_PR], sessionWait: "Waits for the Talk session in w3 to end" });
  assert.equal(runStatus(waitingRound, [waitingRound]), "blocked");
  assert.equal(waitNote(waitingRound, [waitingRound]), "Waits for the Talk session in w3 to end");
  assert.deepEqual(runActions(waitingRound, undefined, [waitingRound]), ["remove"]);
  const free = run({ phase: "queued", review: [OPEN_PR] });
  assert.equal(runStatus(free, [free]), "queued", "POSITIVE CONTROL: the same round with no hold starts");
  const reran = withOpenPull({ checkHeads: { [OPEN_PR.url]: { head: "1a2b3c4d5e6f", step: "rerun", note: "Reran test on 1a2b3c4d: a runner was lost" } } });
  assert.equal(checkNote(reran), "Reran test on 1a2b3c4d: a runner was lost");
  assert.equal(checkNote({ ...reran, phase: "running" }), null, "a run in a round says nothing of the last one's");
  assert.equal(checkNote(withOpenPull({ checkHeads: { [OPEN_PR.url]: { head: "1a2b3c4d5e6f", step: "round" } } })), null, "a head answered by a round has no line");
  assert.equal(reasonOf({ ...reran, handedBack: "Reran test on 1a2b3c4d: a runner was lost" }).line, null, "the card says the line once");
});

test("A11-154: a parked run the board handed back keeps its question one click away, and a rerun note goes with the pull request", () => {
  const parked = withOpenPull({ outcome: { kind: "needs-human", reason: "which colour?" }, handedBack: "The pull requests keep getting feedback: the board answered 3 rounds on its own and stopped." });
  assert.deepEqual(reasonOf(parked), { line: `Off the escalation list: ${parked.handedBack}`, question: "Off the escalation list: which colour?" });
  assert.deepEqual(reasonOf(withOpenPull({ outcome: { kind: "needs-human", reason: "which colour?" } })), { line: "Off the escalation list: which colour?", question: null }, "a run not handed back says its question as the line");
  const note = { [OPEN_PR.url]: { head: "1a2b3c4d5e6f", step: "rerun" as const, note: "Reran test on 1a2b3c4d: a runner was lost" } };
  assert.equal(checkNote(withOpenPull({ checkHeads: note })), "Reran test on 1a2b3c4d: a runner was lost");
  assert.equal(checkNote(run({ checkHeads: note, pullStates: { [OPEN_PR.url]: "merged" }, review: [OPEN_PR] })), null, "a merged pull request has no checks to say anything of");
});

// A11-161: what the board says when the reviewer is off and when the publisher is. The words are the ticket's, exactly.
test("A11-161: the words the board says of a reviewer that is off, and of a machine where people review, are the ticket's exactly", () => {
  assert.equal(REVIEWER_OFF_BANNER, "Reviews are required and the reviewer is off");
  assert.equal(REVIEWER_OFF_LINE, "waiting on the reviewer (off)");
  assert.equal(AWAITING_PERSON_LINE, "awaiting your review");
});

test("A11-161: the banner is the reviewer's only when reviews are required and it is off: not for a reviewer that is on, not for none that is not required, and not for an instance that sends no state", () => {
  assert.equal(reviewerBanner("off-required"), "Reviews are required and the reviewer is off");
  for (const state of ["on", "none", undefined]) assert.equal(reviewerBanner(state), null, String(state));
});

test("A11-161: a run says \"publishing off\" only when it would be offered for Publish on a machine whose publisher is installed and switched off", () => {
  const unreviewed = shipped({ pullHeads: { "https://github.com/x/a/pull/1": { ...GREEN_HEAD, approved: false, review: "none" } } });
  assert.equal(publishingOffLine(shipped(), {}, "off"), "publishing off", "Ready to merge");
  assert.equal(publishingOffLine(unreviewed, { publishWhen: "awaiting-review" }, "off"), "publishing off", "awaiting review on a machine that publishes before review");
  for (const [why, entry] of [["published", shipped({ published: { link: null } })], ["awaiting review", unreviewed], ["a draft", shipped({ outcome: { kind: "draft-pr", prs: [] } })]] as const) {
    assert.equal(publishingOffLine(entry, {}, "off"), null, why);
  }
  for (const publisher of ["on", "none", undefined]) assert.equal(publishingOffLine(shipped(), {}, publisher), null, String(publisher));
});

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
  const merged = (fields: Partial<ViewEntry>): ViewEntry => run({ outcome: { kind: "ready-pr", prs: [{ url: STEP_PR }] }, pullStates: { [STEP_PR]: "merged" }, declared: READ, ...fields });
  const stalled = merged({ partial: "step 9 of 9: the docs" });
  assert.equal(runStatus(stalled), "needs-you");
  assert.equal(reasonOf(stalled).line, "Off the escalation list: Partial merged: step 9 of 9: the docs. It names step 9 of 9, the last, with Partial: the last step closes the ticket");
  assert.equal(reasonOf(merged({ partial: "the docs" })).line, "Off the escalation list: Partial merged: the docs. It names no step, so nothing was queued: queue it to start what remains");
  assert.equal(reasonOf(merged({ partial: "step 1 of 9", steps: [{ step: 1, of: 9, prs: [] }] })).line, "Off the escalation list: Partial merged: step 1 of 9. Step 1 is not after step 1: nothing was queued");
  const byPerson = merged({ partial: "the docs", trackerState: "completed", completedBy: "person" });
  assert.deepEqual([runStatus(byPerson), reasonOf(byPerson).line], ["completed", "completed: a11ign/agent-org #1811 merged"], "a ticket a person completed is completed, and the card says what completed it (A11-178)");
  assert.equal(runStatus(merged({})), "completed", "a pull request with no declaration completes the run as before");
  assert.equal(reasonOf(merged({})).line, "completed: a11ign/agent-org #1811 merged");
});

test("A11-178: a ticket the tracker completed while the run's work was partial reads Needs you, with the declaration and why the board could not put it back, until a person is found to have completed it", () => {
  const merged = (fields: Partial<ViewEntry>): ViewEntry => run({ outcome: { kind: "ready-pr", prs: [{ url: STEP_PR }] }, pullStates: { [STEP_PR]: "merged" }, declared: READ, partial: "step 1 of 9: the board", trackerState: "completed", ...fields });
  const early = merged({});
  assert.deepEqual([runStatus(early), reasonOf(early).line], ["needs-you", "Off the escalation list: Done in the tracker, but its last merged pull request declared Partial: step 1 of 9: the board; the board could not put it back (it has not been asked yet)"]);
  const refused = merged({ reopenFailure: "Linear answered 502: bad gateway" });
  assert.equal(reasonOf(refused).line, "Off the escalation list: Done in the tracker, but its last merged pull request declared Partial: step 1 of 9: the board; the board could not put it back (Linear answered 502: bad gateway)");
  assert.deepEqual([runStatus(merged({ completedBy: "person" })), runStatus(merged({ partial: undefined })), runStatus(merged({ trackerState: undefined }))], ["completed", "completed", "needs-you"],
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

test("A11-171: a talk session is Talking while it runs and while it waits parked, whatever plan it carries, and it offers Talk while it holds its pane", () => {
  const plan = { model: "opus", effort: "max" };
  const talk = (phase: string, fields: Partial<ViewEntry> = {}): ViewEntry => ({ ticket: { key: "NBF-1" }, phase, talk: true, plan, ...fields });
  assert.equal(runStatus(talk("running", { workspace: "w1", pane: "w1:p1" })), "talking", "not Planning");
  assert.equal(runStatus(talk("finished", { workspace: "w1", pane: "w1:p1", outcome: { kind: "needs-human" } })), "talking", "waiting for the person in the terminal, not Needs you");
  assert.equal(runStatus(talk("finished", { outcome: { kind: "needs-human" } })), "needs-you", "its pane closed: the session is over");
  assert.equal(runStatus(talk("queued")), "queued", "a queued one holds no pane yet");
  assert.equal(runStatus(talk("running", { workspace: "w1", pane: "w1:p1", waiting: true })), "needs-you", "an agent blocked on a person still needs them");
  assert.equal(runStatus(talk("finished", { workspace: "w1", pane: "w1:p1", trackerState: "completed", outcome: { kind: "needs-human" } })), "completed", "a settled run is not Talking, whatever pane it holds");
  assert.deepEqual(runActions(talk("running", { workspace: "w1", pane: "w1:p1" })), ["talk", "stop"]);
  assert.deepEqual(runActions(talk("finished", { workspace: "w1", pane: "w1:p1", outcome: { kind: "needs-human" } })), ["talk", "close", "dismiss"]);
  const parked: ViewEntry = { ticket: { key: "NBF-1" }, phase: "finished", workspace: "w1", pane: "w1:p1", outcome: { kind: "needs-human" } };
  assert.deepEqual(runActions(parked), ["close", "dismiss"], "a parked run that is no talk session gains no Talk");
});

test("A11-171: a batch's tickets that wait for a person on its one pane say so, naming the others that share it, and nothing else says it", () => {
  const parked = (key: string, fields: Partial<ViewEntry> = {}): ViewEntry => ({ ticket: { key }, phase: "finished", batch: "b0-0", workspace: "w1", pane: "w1:p1", outcome: { kind: "needs-human" }, ...fields });
  const entries = [parked("NBF-2"), parked("NBF-3"), parked("NBF-4"), { ticket: { key: "NBF-1" }, phase: "queued" }, parked("NBF-5", { batch: "b9-9", workspace: "w9" })];
  assert.equal(sharedRunNote(entries[0], entries), "Planned together with NBF-3, NBF-4: answer in the batch's terminal");
  assert.equal(sharedRunNote(entries[2], entries), "Planned together with NBF-2, NBF-3: answer in the batch's terminal");
  assert.equal(sharedRunNote(entries[3], entries), null, "a ticket that left the batch with its plan");
  assert.equal(sharedRunNote(entries[4], entries), null, "alone on its pane");
  assert.equal(sharedRunNote(parked("NBF-2", { workspace: undefined, pane: undefined }), entries), null, "its pane is closed: nothing to answer in");
  assert.equal(sharedRunNote({ ...entries[0], phase: "running" }, entries), null, "still planning: nobody is asked anything");
  const talking = (key: string): ViewEntry => ({ ticket: { key }, phase: "running", talk: true, batch: "b0-0", workspace: "w5", pane: "w5:p1" });
  assert.equal(sharedRunNote(talking("NBF-2"), [talking("NBF-2"), talking("NBF-3")]), "Planned together with NBF-3: answer in the batch's terminal", "a batch's talk session too");
});

test("A11-171: every card of a batch, and every press of Talk, names the same terminal tab", () => {
  const card = (key: string, batch?: string): ViewEntry => ({ ticket: { key }, phase: "running", ...(batch ? { batch } : {}) });
  assert.equal(terminalTab(card("NBF-2", "b0-0")), terminalTab(card("NBF-3", "b0-0")));
  assert.notEqual(terminalTab(card("NBF-2")), terminalTab(card("NBF-3")));
  assert.equal(terminalTab(card("NBF-2")), "terminal-NBF-2");
});

test("A11-173: a Completed run's line says completed: a11ign/agent-org #1815, a11ign/plugin #9 merged", () => {
  const both = run({ outcome: { kind: "ready-pr", prs: [{ url: ATOMAUT_PR }, { url: PLUGIN_PR }] }, pullStates: { [ATOMAUT_PR]: "merged", [PLUGIN_PR]: "merged" } });
  assert.equal(runStatus(both), "completed");
  assert.deepEqual(reasonOf(both), { line: "completed: a11ign/agent-org #1815, a11ign/plugin #9 merged", question: null });
  const reviewed = run({ outcome: { kind: "reviewed", prs: [{ url: ATOMAUT_PR }] }, pullStates: { [ATOMAUT_PR]: "merged" } });
  assert.equal(reasonOf(reviewed).line, "completed: a11ign/agent-org #1815 merged", "a reviewed run too");
  const closedOne = run({ outcome: { kind: "ready-pr", prs: [{ url: ATOMAUT_PR }, { url: PLUGIN_PR }] }, pullStates: { [ATOMAUT_PR]: "merged", [PLUGIN_PR]: "closed" } });
  assert.equal(reasonOf(closedOne).line, "completed: a11ign/agent-org #1815 merged", "only the pull requests that merged are named");
  const doneAfterReview = run({ outcome: { kind: "done", reason: "PR #1815 is merged", evidence: ["e"] } as never, review: [{ url: ATOMAUT_PR }], pullStates: { [ATOMAUT_PR]: "merged" } });
  assert.deepEqual(reasonOf(doneAfterReview), { line: "completed: a11ign/agent-org #1815 merged", question: "PR #1815 is merged" }, "a done's reason stays one click away");
  const doneAlone = run({ outcome: { kind: "done", reason: "nothing to build", evidence: ["e"] } as never });
  assert.deepEqual(reasonOf(doneAlone), { line: "nothing to build", question: null }, "a done with no merged pull request keeps its reason as the line");
  const partial = { ...both, partial: "step 1 of 3", declared: READ };
  assert.deepEqual([runStatus(partial), reasonOf(partial).line], ["needs-you", null], "a partial run is not Completed, and does not say it was");
});

test("A11-173: a run with After-merge lines reads Completed, not Needs you, and says how many it listed", () => {
  const listed = run({ ticket: { key: "A11-145", url: "https://linear.app/a11ign/issue/A11-145" }, outcome: { kind: "ready-pr", prs: [{ url: STEP_PR }] }, pullStates: { [STEP_PR]: "merged" },
    afterMerge: [{ line: "the laptop run shows 3 of 3. The chairman, after merge.", owner: "The chairman" }, { line: "a second check", owner: null }] });
  assert.equal(runStatus(listed), "completed");
  assert.equal(reasonOf(listed).line, "completed: a11ign/agent-org #1811 merged; 2 after-merge checks listed");
  assert.equal(reasonOf({ ...listed, afterMerge: [listed.afterMerge![0]] }).line, "completed: a11ign/agent-org #1811 merged; 1 after-merge check listed");
});

test("A11-302: the After-merge checks list is the person's own: the open checks that wait on them for an item of the escalation list, and the failed ones they closed with no follow-up, oldest first", () => {
  const url = "https://linear.app/a11ign/issue/A11-145";
  const runs = [
    { ticket: { key: "A11-145", url }, finishedAt: 2_000, afterMerge: [{ line: "the laptop run shows 3 of 3. The chairman, after merge.", owner: "The chairman" }, { line: "a second check", owner: null }] },
    { ticket: { key: "A11-150" }, finishedAt: 1_000, afterMerge: [{ line: "The release manager: a live check", owner: null }] },
    { ticket: { key: "A11-146" } },
  ];
  const planned = (line: string, escalation: string) => ({ line, runner: "person" as const, escalation, evidence: "the person's word" });
  const seeded = seedChecks(emptyChecks(), runs, 9_000, new Map([
    ["A11-150", [planned("The release manager: a live check", "outward")]],
    ["A11-145", [planned("the laptop run shows 3 of 3. The chairman, after merge.", "legal"), planned("a second check", "access")]],
  ]));
  assert.deepEqual(afterMergeChecks(seeded), [
    { id: "A11-150#1", key: "A11-150", url: null, line: "The release manager: a live check", runner: "person", listedAt: 1_000, state: "open", owner: "The release manager", followUpText: null, needsYou: "outward-facing", overdue: false },
    { id: "A11-145#1", key: "A11-145", url, line: "the laptop run shows 3 of 3. The chairman, after merge.", runner: "person", listedAt: 2_000, state: "open", owner: "The chairman", followUpText: null, needsYou: "legal or licensing", overdue: false },
    { id: "A11-145#2", key: "A11-145", url, line: "a second check", runner: "person", listedAt: 2_000, state: "open", owner: "run by the person", followUpText: null, needsYou: "money, access or security", overdue: false },
  ], "oldest first, with its runner where the line names no one; a run with none adds none");
  const close = (file: ChecksFile, id: string, result: "passed" | "failed") => {
    const closed = closeCheck(file, id, { result, evidence: "seen on the board", by: "person" }, 10_000);
    assert.ok(closed.ok);
    return closed.file;
  };
  const failed = close(close(seeded, "A11-150#1", "passed"), "A11-145#2", "failed");
  assert.deepEqual(afterMergeChecks(failed).map(({ id, state }) => [id, state]), [["A11-145#1", "open"], ["A11-145#2", "failed"]], "a passed check leaves; a failed one stays until its follow-up is decided");
  assert.match(afterMergeChecks(failed)[1].followUpText ?? "", /^Follow-up to A11-145: its after-merge check failed\./);
  const decided = decideFollowUp(failed, "A11-145#2", null);
  assert.ok(decided.ok);
  assert.deepEqual(afterMergeChecks(decided.file).map(({ id }) => id), ["A11-145#1"], "a decided follow-up takes the failed check off the list");
  assert.deepEqual(afterMergeChecks(emptyChecks()), []);
});

test("A11-302: a failure the person (or, before A11-302, their session) closed with no follow-up stays on the person's list, and one the org closed does not", () => {
  const base = { id: "A11-1#1", key: "A11-1", url: null, line: "x", owner: null, runner: "agent" as const, listedAt: 1, state: "failed" as const, result: "seen", closedAt: 2 };
  const file: ChecksFile = { checks: Object.fromEntries([{ ...base, closedBy: "session" as const, runner: "session" as const }, { ...base, id: "A11-2#1", closedBy: "person" as const }, { ...base, id: "A11-3#1", closedBy: "agent" as const }, { ...base, id: "A11-4#1", closedBy: "board" as const }].map((one) => [one.id, one])) };
  assert.deepEqual(afterMergeChecks(file).map(({ id }) => id), ["A11-1#1", "A11-2#1"]);
});

test("A11-302: the person's list shows no board or agent check, however old, and a ticket's checks of every runner are its Run detail's", () => {
  const runs = [{ ticket: { key: "A11-145" }, finishedAt: 1_000, afterMerge: [{ line: "one", owner: null }, { line: "two", owner: null }, { line: "three", owner: null }, { line: "four", owner: "The chairman" }] }];
  const seeded = seedChecks(emptyChecks(), runs, 9_000, new Map([["A11-145", [
    { line: "one", runner: "board" as const, observe: { kind: "wake" as const }, evidence: "x" }, { line: "two", runner: "agent" as const, evidence: "x" }, { line: "three", runner: "person" as const, escalation: "legal", evidence: "x" },
  ]]]));
  const file: ChecksFile = { checks: { ...seeded.checks, "A11-145#5": { ...seeded.checks["A11-145#1"], id: "A11-145#5", runner: "session" } } };
  assert.deepEqual(afterMergeChecks(file).map(({ id }) => id), ["A11-145#3"], "only the one that waits on the person for an item of the list");
  assert.deepEqual(ticketChecks(file, "A11-145").map(({ id, runner, state, watching }) => [id, runner, state, watching]), [
    ["A11-145#1", "board", "open", "the board waking a run on its declared wait"], ["A11-145#2", "agent", "open", null], ["A11-145#3", "person", "open", null], ["A11-145#4", "agent", "open", null], ["A11-145#5", "session", "open", "the board waking a run on its declared wait"],
  ], "the Run detail lists every check of the ticket, whoever runs it");
  assert.deepEqual(ticketChecks(file, "A11-999"), []);
});

test("A11-175: a finished step-3 run holds its step's paths and its pull request's files, not the plan's", () => {
  const run = stepThree({ stepPaths: { "2": ["agent-org:plugins/identity/"], "3": ["agent-org:plugins/github/", "agent-org:src/ticket-mode/reviewer-port.ts"], "4": ["agent-org:src/ticket-port/"] } });
  assert.deepEqual(footprintOf(run), ["agent-org:plugins/github/", "agent-org:src/ticket-mode/reviewer-port.ts", "agent-org:plugins/github/reviews.ts", "agent-org:src/ticket-mode/reviewer-port.ts"]);
  for (const file of ["src/ticket-mode/pool-settle.ts", "src/ticket-mode/safety-prompt.ts", "plugins/identity/gh.ts", "src/ticket-port/port.ts"]) {
    const waiting = waitingOn([`agent-org:${file}`], { ticket: { key: "A11-173" } });
    assert.equal(overlapWait(waiting, [run, waiting]), null, `${file} is another step's, or no step's: not held`);
    assert.equal(runStatus(waiting, [run, waiting]), "queued");
  }
  const sharing = waitingOn(["agent-org:plugins/github/pull-feedback.ts"], { ticket: { key: "A11-173" } });
  assert.deepEqual(overlapWait(sharing, [run, sharing]), { key: "A11-160", pull: "1824", path: "plugins/github/pull-feedback.ts", overlaps: [{ path: "plugins/github/pull-feedback.ts", folderOf: "A11-160", folder: "plugins/github/" }] }, "a file in its step's directory still holds");
  const touched = waitingOn(["agent-org:src/ticket-mode/reviewer-port.ts"], { ticket: { key: "A11-173" } });
  assert.equal(overlapWait(touched, [run, touched])?.key, "A11-160", "and so does a file its pull request changes");
});

test("A11-175: a step with no paths of its own holds only its open pull request's files, as A11-160's does, whose plan numbers its steps as table rows", () => {
  const run = stepThree();
  assert.deepEqual(footprintOf(run), ["agent-org:plugins/github/reviews.ts", "agent-org:src/ticket-mode/reviewer-port.ts"], "no new read of its plan: its partial names the step, and its pull request is open");
  for (const file of ["src/ticket-mode/pool-settle.ts", "src/ticket-mode/safety-prompt.ts"]) {
    const waiting = waitingOn([`agent-org:${file}`], { ticket: { key: file.includes("settle") ? "A11-173" : "A11-174" } });
    assert.equal(overlapWait(waiting, [run, waiting]), null, `${file}: the pull request does not touch it, so the chairman need not press Start`);
    assert.equal(waitNote(waiting, [run, waiting]), null);
  }
  const touching = waitingOn(["agent-org:src/ticket-mode/reviewer-port.ts"]);
  assert.deepEqual(overlapWait(touching, [run, touching]), { key: "A11-160", pull: "1824", path: "src/ticket-mode/reviewer-port.ts", overlaps: [{ path: "src/ticket-mode/reviewer-port.ts", folderOf: null, folder: null }] });
  const unread = stepThree({ pullFiles: undefined });
  assert.deepEqual(footprintOf(unread), [], "a pull request whose files are not read holds none by name");
  const waiting = waitingOn(["agent-org:src/ticket-mode/pool-settle.ts"]);
  assert.deepEqual(overlapWait(waiting, [unread, waiting]), { key: "A11-160", pull: "1824", path: null, overlaps: [] }, "but its repository is held until a watch reads them (A11-125)");
  const review = stepThree({ phase: "queued", review: [pulled(STEP_PULL)] });
  assert.deepEqual(footprintOf(review), footprintOf(run), "a review round of the step holds the same");
  const merged = stepThree({ pullStates: { [STEP_PULL]: "merged" } });
  assert.deepEqual(footprintOf(merged), PLAN_PATHS, "a step whose pull request is merged has none open: its footprint is the plan's, and it holds nothing since it is not holding (finished, no pull request open)");
  const mergedWaiting = waitingOn(["agent-org:src/ticket-mode/reviewer-port.ts"]);
  assert.equal(overlapWait(mergedWaiting, [merged, mergedWaiting]), null);
});

test("A11-175: a review round on a step's open pull request holds that pull request's files, queued or running, and not the whole plan: the incident's A11-173 and A11-174 stay free while the round answers the reviewer", () => {
  const round = stepThree({ phase: "queued", review: [pulled(STEP_PULL)] });
  const running = stepThree({ phase: "running", review: [pulled(STEP_PULL)] });
  const files = ["agent-org:plugins/github/reviews.ts", "agent-org:src/ticket-mode/reviewer-port.ts"];
  assert.deepEqual([footprintOf(round), footprintOf(running)], [files, files]);
  const waiting = waitingOn(["agent-org:src/ticket-mode/pool-settle.ts"], { ticket: { key: "A11-173" } });
  assert.equal(overlapWait(waiting, [running, waiting]), null);
});

test("A11-175: a running step with no paths and no pull request holds the whole plan, and so does a worker that is still going with a pull request open", () => {
  const running = holderOf("A11-160", { phase: "running", paths: PLAN_PATHS, steps: [{ step: 1, of: 9, prs: [] }, { step: 2, of: 9, prs: [] }] });
  assert.deepEqual(footprintOf(running), PLAN_PATHS, "step 3 is running and its files are unknown (A11-125)");
  const waiting = waitingOn(["agent-org:src/ticket-mode/pool-settle.ts"]);
  assert.equal(overlapWait(waiting, [running, waiting])?.key, "A11-160");
  const going = { ...running, outcome: { kind: "ready-pr", prs: [pulled(STEP_PULL)] } as ViewEntry["outcome"], pullFiles: { [STEP_PULL]: STEP_3_FILES } };
  assert.deepEqual(footprintOf(going), [...PLAN_PATHS, "agent-org:plugins/github/reviews.ts", "agent-org:src/ticket-mode/reviewer-port.ts"], "its worker may push more files than the pull request has now");
  const single = holderOf("APP-1", { phase: "finished", paths: PLAN_PATHS, outcome: { kind: "ready-pr", prs: [pulled(STEP_PULL)] }, pullFiles: { [STEP_PULL]: STEP_3_FILES } });
  assert.deepEqual(footprintOf(single), [...PLAN_PATHS, "agent-org:plugins/github/reviews.ts", "agent-org:src/ticket-mode/reviewer-port.ts"], "a run that is no step of a plan holds what it always held");
});

test("A11-175: a running step holds its step's paths, from the steps merged before it, and step 1 is the step of a plan whose sections list paths", () => {
  const stepPaths = { "1": ["agent-org:src/a/"], "2": ["agent-org:src/b/"], "3": ["agent-org:src/c/"] };
  assert.deepEqual(footprintOf(holderOf("APP-1", { phase: "running", paths: PLAN_PATHS, stepPaths, steps: [{ step: 1, of: 3, prs: [] }, { step: 2, of: 3, prs: [] }] })), ["agent-org:src/c/"]);
  assert.deepEqual(footprintOf(holderOf("APP-1", { phase: "running", paths: PLAN_PATHS, stepPaths })), ["agent-org:src/a/"], "no step merged and none declared: the first");
  assert.deepEqual(footprintOf(holderOf("APP-1", { phase: "running", paths: PLAN_PATHS, stepPaths, steps: [{ step: 3, of: 3, prs: [] }] })), PLAN_PATHS, "past the last section there is no step to hold: the plan's, as before");
});

test("A11-175: a queued later step contests only its step's paths, so it waits on nobody else in the plan's directories", () => {
  const stepPaths = { "3": ["agent-org:plugins/github/"], "4": ["agent-org:src/ticket-port/"] };
  const later = (patch: Partial<ViewEntry> = {}) => waitingOn(PLAN_PATHS, { ticket: { key: "A11-160" }, stepPaths, steps: [{ step: 1, of: 9, prs: [] }, { step: 2, of: 9, prs: [] }], ...patch });
  const other = holderOf("A11-190", { phase: "running", paths: ["agent-org:src/ticket-mode/pool.ts"] });
  assert.equal(overlapWait(later(), [other, later()]), null, "the whole plan's src/ would hold this run behind A11-190; its step 3 does not");
  const alike = holderOf("A11-191", { phase: "running", paths: ["agent-org:plugins/github/reviews.ts"] });
  assert.deepEqual(overlapWait(later(), [alike, later()]), { key: "A11-191", pull: null, path: "plugins/github/", overlaps: [{ path: "plugins/github/reviews.ts", folderOf: "A11-160", folder: "plugins/github/" }] }, "and a holder of its step's path still holds it");
  assert.equal(overlapWait(later({ steps: [{ step: 1, of: 9, prs: [] }, { step: 2, of: 9, prs: [] }, { step: 3, of: 9, prs: [] }] }), [alike]), null, "step 4 contests step 4's paths, not step 3's");
  const noPaths = later({ stepPaths: undefined });
  assert.equal(overlapWait(noPaths, [other, noPaths])?.key, "A11-190", "a step whose plan lists no paths for it contests the whole plan: its files are unknown");
});

test("A11-497: a blocker the planner broke holds nothing and the card says why, unless the run's own worker waited on that ticket again", () => {
  const blocker = { key: "NBF-1", state: "unstarted", status: "Todo", pulls: {} };
  const broken = { ticket: { key: "NBF-2" }, phase: "queued", blockers: [blocker], brokenBlockers: [{ key: "NBF-1", reason: "NBF-2 goes first" }] } as unknown as ViewEntry;
  assert.deepEqual(waitsOn(broken, [broken]), []);
  assert.equal(releasedNote(broken), "Not waiting on NBF-1: the planner broke a wait cycle here (NBF-2 goes first)");
  const waitedAgain = { ...broken, stoppedForBlocker: { at: 1, keys: ["NBF-1"] } } as unknown as ViewEntry;
  assert.deepEqual(waitsOn(waitedAgain, [waitedAgain]).map(({ key }) => key), ["NBF-1"], "a wait its worker declared later holds");
  assert.equal(releasedNote(waitedAgain), null);
});

test("HEY-25: a row of the person's list whose line names no owner says who runs it", () => {
  const base = { key: "A11-1", url: null, line: "x", owner: null, listedAt: 1, state: "failed" as const, result: "seen", closedAt: 2, closedBy: "person" as const };
  const file: ChecksFile = { checks: Object.fromEntries((["agent", "board", "session"] as const).map((runner, at) => [`A11-1#${at}`, { ...base, id: `A11-1#${at}`, runner, listedAt: at }])) };
  assert.deepEqual(afterMergeChecks(file).map(({ owner }) => owner), ["run by an agent", "run by the board", "run by the session (retired)"]);
});

test("HEY-121: an open person check stored with owner Runner says it is run by the person, and the record is unchanged", () => {
  const record = { id: "A11-1#1", key: "A11-1", url: null, line: "Runner: person. Check the log.", owner: "Runner", runner: "person" as const, escalation: "legal", listedAt: 1, state: "open" as const };
  const file: ChecksFile = { checks: { "A11-1#1": record } };
  assert.deepEqual(afterMergeChecks(file).map(({ owner }) => owner), ["run by the person"]);
  assert.equal(file.checks["A11-1#1"].owner, "Runner", "the stored check is not rewritten");
});

test("HEY-25: a ticket's checks carry why no run holds them", () => {
  const base = { key: "A11-1", url: null, line: "x", owner: null, listedAt: 1, state: "open" as const, runner: "agent" as const };
  const file: ChecksFile = { checks: { "A11-1#1": { ...base, id: "A11-1#1", waitingFor: "release" }, "A11-1#2": { ...base, id: "A11-1#2" } } };
  assert.deepEqual(ticketChecks(file, "A11-1").map(({ waitingFor }) => waitingFor), ["release", undefined]);
});
