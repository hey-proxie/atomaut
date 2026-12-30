import assert from "node:assert/strict";
import { test } from "node:test";

import { runChoiceLabel, writerChoiceLabel } from "../queue-view/board-view.ts";
import type { UrlHolder } from "./pull-requests/listed-pulls.types.ts";
import { pullAnswer } from "./pull-requests/pull-answer.ts";
import { settledByPulls } from "./pull-requests/pull-settled.ts";
import { AWAITING_PERSON_LINE, REVIEWER_OFF_BANNER, REVIEWER_OFF_LINE, reviewerBanner } from "./pull-reviews/pull-review-state.ts";
import { unplannedCount } from "./pull-status-and-notes/pick-and-queue-labels.ts";
import { runActions } from "./pull-status-and-notes/run-actions.ts";
import { rebaseNote } from "./pull-status-and-notes/stack-notes.ts";
import { runStatus } from "./pull-status-and-notes/status-and-holds.ts";
import { terminalLink } from "./pull-status-and-notes/terminal-links.ts";
import { waitNote } from "./pull-status-and-notes/waits-text.ts";
import type { ApprovedFlag } from "./run-outcome-cards.types.ts";
import { checkNote, reasonOf } from "./run-reason.ts";
import { publishingOffLine } from "./run-view/publishing-off.ts";
import { GREEN_HEAD, run, shipped, viewTicket } from "./view-entries-fixture.ts";
import { HANDED_BACK, RUN_STATUSES, type ViewEntry } from "./view-types-and-filters.ts";
import { isParked } from "./waits/crashed-blockers.ts";

function assertOutcomeFollowsItsPulls(outcome: NonNullable<ViewEntry["outcome"]>, url: string, review: UrlHolder[]) {
  const finished = run({ outcome, review, pullStates: { [url]: "open" } });
  assert.notEqual(runStatus(finished), "completed", `${outcome.kind}: open is not done`);
  assert.equal(runStatus({ ...finished, pullStates: { [url]: "merged" } }), "completed", `${outcome.kind}: merged is Completed`);
  assert.equal(runStatus({ ...finished, pullStates: { [url]: "closed" } }), "cancelled", `${outcome.kind}: closed unmerged is Cancelled`);
}

test("A11-153: a finished run whose pull requests have all merged is Completed, whatever kind its outcome was, and one whose all closed unmerged is Cancelled", () => {
  const url = "https://github.com/x/y/pull/1";
  const other = "https://github.com/x/y/pull/2";
  const review = [{ url }];
  for (const outcome of [{ kind: "needs-human", reason: "which colour?" }, { kind: "crashed", reason: "x" }, { kind: "stopped" }, { kind: "no-outcome" }, { kind: "wrong-repo", where: "a/b" }]) {
    assertOutcomeFollowsItsPulls(outcome, url, review);
  }
  const pair = run({ outcome: { kind: "needs-human", reason: "q" }, review: [{ url }, { url: other }] });
  assert.equal(runStatus({ ...pair, pullStates: { [url]: "merged", [other]: "open" } }), "needs-you", "one still open keeps it open");
  assert.equal(runStatus({ ...pair, pullStates: { [url]: "merged", [other]: "closed" } }), "completed", "a merge and a close is Completed, as for a result");
  assert.equal(settledByPulls(run({ outcome: { kind: "needs-human", reason: "q" }, pullStates: { [url]: "merged" } })), null, "a pull request the ticket links but the run did not make is not its work");
  assert.equal(runStatus(run({ trackerState: "canceled", outcome: { kind: "needs-human", reason: "q" }, review, pullStates: { [url]: "merged" } })), "cancelled", "the tracker's word still comes first");
});

test("A11-153: a needs-human run reads its pull request's answer: approved at its head, or a head that is not the one it ended at, and nothing else", () => {
  const url = "https://github.com/x/y/pull/1";
  const other = "https://github.com/x/y/pull/2";
  const asked = run({ outcome: { kind: "needs-human", reason: "Does a copy run satisfy the done-when?" }, review: [{ url }], pullStates: { [url]: "open" }, outcomeHeads: { [url]: "h1" } });
  const heads = (head: string, { approved = false }: ApprovedFlag = {}) => ({ ...asked, pullHeads: { [url]: { head, approved } } });
  assert.equal(pullAnswer(asked), null, "no head read yet: nothing answers it");
  assert.equal(pullAnswer(heads("h1")), null, "the head it ended at, not approved");
  assert.equal(pullAnswer(heads("h2")), "answered");
  assert.equal(pullAnswer(heads("h1", { approved: true })), "approved", "an approval at the head, with no push");
  assert.equal(pullAnswer(heads("h2", { approved: true })), "approved", "approved wins over answered");
  assert.equal(pullAnswer({ ...heads("h2"), outcomeHeads: undefined }), null, "with no head it ended at there is nothing to compare");
  const two = { ...asked, review: [{ url }, { url: other }], pullStates: { [url]: "open", [other]: "open" }, outcomeHeads: { [url]: "h1", [other]: "k1" } };
  assert.equal(pullAnswer({ ...two, pullHeads: { [url]: { head: "h1", approved: true }, [other]: { head: "k1", approved: false } } }), null, "approved needs every open pull request");
  assert.equal(pullAnswer({ ...two, pullHeads: { [url]: { head: "h1", approved: true }, [other]: { head: "k2", approved: false } } }), "answered", "one pushed to is an answer");
  assert.equal(pullAnswer({ ...heads("h2"), pullStates: { [url]: "merged" } }), null, "a merged pull request is no open one");
  assert.equal(pullAnswer({ ...heads("h2"), outcome: { kind: "needs-human", reason: "the outcome file", unreadable: true } }), null, "a push does not fix an outcome file nobody could read");
  assert.equal(pullAnswer({ ...heads("h2"), outcome: { kind: "wrong-repo", where: "a/b" } }), null, "only needs-human is answered on its pull request");
  assert.equal(pullAnswer({ ...heads("h2"), phase: "running" }), null);
  assert.deepEqual([asked, heads("h1"), heads("h2"), heads("h1", { approved: true })].map((entry) => runStatus(entry)), ["needs-you", "needs-you", "awaiting-review", "awaiting-review"]);
});

test("A11-153: a card says Answered or Approved in place of the question, keeps the question one click away, and never says a note twice", () => {
  const url = "https://github.com/x/y/pull/1";
  const question = "Does a copy run satisfy the done-when?";
  const asked = run({ outcome: { kind: "needs-human", reason: question }, review: [{ url }], pullStates: { [url]: "open" }, outcomeHeads: { [url]: "h1" } });
  assert.deepEqual(reasonOf(asked), { line: `Off the escalation list: ${question}`, question: null }, "unanswered, the question is the line");
  assert.deepEqual(reasonOf({ ...asked, pullHeads: { [url]: { head: "h2", approved: false } } }), { line: "Answered: awaiting review", question });
  assert.deepEqual(reasonOf({ ...asked, pullHeads: { [url]: { head: "h1", approved: true } } }), { line: "Approved", question });
  const note = "Resolving a conflict with A11-144 in doctor.ts";
  const stacked = { ...asked, stackBase: { key: "A11-144", repo: "agent-org", branch: "b", sha: "a".repeat(40), conflict: { head: "b".repeat(40), files: ["src/install/doctor.ts"] } } };
  assert.equal(rebaseNote(stacked), note);
  assert.deepEqual(reasonOf({ ...stacked, outcome: { kind: "needs-human", reason: note } }), { line: null, question: null }, "a reason that is the rebase note on the card is not said again");
  assert.deepEqual(reasonOf({ ...asked, retargets: { u: "retarget it" }, outcome: { kind: "needs-human", reason: "retarget it" } }), { line: null, question: null }, "nor a retarget note");
  assert.deepEqual(reasonOf({ ...asked, verdictNotPosted: "no verdict", outcome: { kind: "needs-human", reason: "no verdict" } }), { line: null, question: null }, "nor a verdict note");
  assert.deepEqual(reasonOf({ ...stacked, outcome: { kind: "needs-human", reason: note }, pullHeads: { [url]: { head: "h2", approved: false } } }),
    { line: "Answered: awaiting review", question: null }, "answered, the duplicate is not kept as the question either");
});

test("a parked run is a finished one that kept its workspace, and every outcome that parks a run reads as Needs you", () => {
  assert.equal(isParked({ ticket: { key: "NBF-1" }, phase: "finished", workspace: "w1" }), true);
  assert.equal(isParked({ ticket: { key: "NBF-1" }, phase: "running", workspace: "w1" }), false, "a live run is not parked");
  assert.equal(isParked({ ticket: { key: "NBF-1" }, phase: "finished" }), false, "a closed run is not parked");
  for (const kind of HANDED_BACK) {
    assert.equal(runStatus({ ticket: { key: "NBF-1" }, phase: "finished", outcome: { kind } }), "needs-you", `${kind} parks the run, so the board must ask for a person`);
  }
});

test("a run's terminal link fills the machine's template with its workspace, pane and key, encoded, and there is none without both", () => {
  const live: ViewEntry = { ticket: { key: "NBF-1" }, phase: "running", workspace: "w3", pane: "w3:p1" };
  assert.equal(terminalLink("http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal", live), "http://127.0.0.1:7318/?ws=w3&pane=w3%3Ap1&view=terminal");
  assert.equal(terminalLink("http://h/{key}/{pane}/{pane}", live), "http://h/NBF-1/w3%3Ap1/w3%3Ap1", "every placeholder, each time it appears");
  assert.equal(terminalLink(null, live), null, "the machine serves no terminal");
  assert.equal(terminalLink("http://h/{pane}", { ...live, pane: undefined }), null, "a run still starting has no pane yet");
  assert.equal(terminalLink("http://h/{pane}", { ticket: { key: "NBF-1" }, phase: "finished" }), null, "a closed run has no terminal");
});

test("a run planning its ticket is Planning, with its own filter after In progress; one queued to be planned is Queued", () => {
  const plan = { model: "opus", effort: "max" };
  assert.equal(runStatus({ ticket: { key: "A" }, phase: "running", plan }), "planning");
  assert.equal(runStatus({ ticket: { key: "A" }, phase: "running", plan, waiting: true }), "needs-you", "a planning run waiting on a person needs you");
  assert.equal(runStatus({ ticket: { key: "A" }, phase: "queued", plan }), "queued");
  assert.equal(runStatus({ ticket: { key: "A" }, phase: "running" }), "working");
  const order = RUN_STATUSES.map(({ status }) => status);
  assert.equal(order.indexOf("waiting"), order.indexOf("working") + 1);
  assert.equal(order.indexOf("planning"), order.indexOf("waiting") + 1);
});

test("the tickets to be planned first are those with no plan of their own", () => {
  const plan = /-plan-[^/]*\.md$/;
  const tickets = [{ ...viewTicket("A", { status: "Backlog", statusOrder: 0, priority: 2, project: null }), uploads: ["A-0001-plan-x.md"] }, viewTicket("B", { status: "Backlog", statusOrder: 0, priority: 2, project: null }), { ...viewTicket("C", { status: "Backlog", statusOrder: 0, priority: 2, project: null }), uploads: ["screenshot.png"] }];
  assert.equal(unplannedCount(tickets, plan), 2);
});

test("a run's row names its model and effort, and a ticket still to be planned names its planning run's first", () => {
  assert.equal(runChoiceLabel({ ticket: { key: "A" }, phase: "queued", model: "sonnet", effort: "high" }), "sonnet/high");
  assert.equal(runChoiceLabel({ ticket: { key: "A" }, phase: "queued", model: "sonnet", effort: "high", plan: { model: "opus", effort: "max" } }), "plan on opus/max, then sonnet/high");
  assert.equal(runChoiceLabel({ ticket: { key: "A" }, phase: "running", model: "sonnet", effort: "high", planned: true }), "sonnet/high on an unattended plan");
});

test("a new-ticket run's card names the model and effort it ran on, and names none for a run queued before they were stamped", () => {
  assert.equal(writerChoiceLabel({ model: "sonnet", effort: "max" }), "sonnet/max");
  assert.equal(writerChoiceLabel({}), "");
  assert.equal(writerChoiceLabel({ model: "sonnet" }), "", "a half-stamped run names none either");
});

const OPEN_PR = { repo: "agent-org", url: "https://github.com/a11ign/agent-org/pull/1802" };

/**
 * A finished run whose pull request is open: a result kind lists it in its outcome, and any other kind (a round that ended needs-human or crashed) keeps it as the round's `review`.
 * @param fields the run's other fields, which override the open pull request
 */
const withOpenPull = (fields: Partial<ViewEntry>): ViewEntry => run({ pullStates: { [OPEN_PR.url]: "open" }, review: [OPEN_PR], ...fields });

function assertRespondOffered(outcome: NonNullable<ViewEntry["outcome"]>) {
  const entry = withOpenPull({ outcome });
  assert.ok(runActions(entry).includes("respond"), `${outcome.kind} with a pull request open`);
  assert.equal(runActions(entry)[0], "respond", `${outcome.kind}: first among the actions`);
}

test("A11-154: Respond is offered on every finished run with an open pull request, whatever its outcome, and on no other", () => {
  for (const outcome of [
    { kind: "needs-human", reason: "which colour?" }, { kind: "crashed", reason: "herdr found no agent" }, { kind: "no-outcome" }, { kind: "wrong-repo", where: "a11ign/control" },
    { kind: "ready-pr", prs: [OPEN_PR] }, { kind: "reviewed", prs: [OPEN_PR] },
  ] as const) {
    assertRespondOffered(outcome as NonNullable<ViewEntry["outcome"]>);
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
