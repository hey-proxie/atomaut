/**
 * Split out of `src/ticket-mode/board-view.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CONCLUDED, HANDED_BACK, RUN_STATUSES, type ViewEntry,
} from "./board-view/view-types-and-filters.ts";
import {
  overrideNote, START_ANYWAY_TITLE, rebaseNote, repoLabel, repoOf, isParked, runActions,
  runStatus, runsShown, shownStatus, statusCounts, terminalLink, waitsOn, waitNote, releasedNote,
  repoOfPull, stackedOn, stackNote, isBeingPublished, isWatched, publishable, publishLabel,
  publishNote, publishTerminalLink, unplannedCount, resumesOnConflict,
} from "./board-view/pull-status-and-notes.ts";
import { pullAnswer } from "./board-view/pull-answer.ts";
import { reasonOf } from "./board-view/run-reason.ts";
import {
  runChoiceLabel, writerChoiceLabel, apiBase, chosenConnection, connectionLabel, safeHref,
} from "./board-view.ts";
import { withoutKeys } from "../lib/without-keys.ts";

import { publishRun, run, shipped, viewTicket } from "./board-view.test.support.ts";

test("A11-153: a needs-human run reads its pull request's answer: approved at its head, or a head that is not the one it ended at, and nothing else", () => {
  const url = "https://github.com/x/y/pull/1";
  const other = "https://github.com/x/y/pull/2";
  const asked = run({ outcome: { kind: "needs-human", reason: "Does a copy run satisfy the done-when?" }, review: [{ url }], pullStates: { [url]: "open" }, outcomeHeads: { [url]: "h1" } });
  const heads = (head: string, { approved = false }: { approved?: boolean } = {}) => ({ ...asked, pullHeads: { [url]: { head, approved } } });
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
  const tickets = [{ ...viewTicket("A", "Backlog", 0, 2, null), uploads: ["A-0001-plan-x.md"] }, viewTicket("B", "Backlog", 0, 2, null), { ...viewTicket("C", "Backlog", 0, 2, null), uploads: ["screenshot.png"] }];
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

test("HEY-184: a blocker with an open pull request in the run's planned repository is waited for, not stacked on, until the run is recorded as stacked on it; any other blocker holds the run as well", () => {
  const draft = "https://github.com/acme/nbl-ui-netbox/pull/12";
  const elsewhere = "https://github.com/acme/nbl-ui-platform-libs/pull/7";
  const stackable = { key: "NBF-1", state: "started", status: "In Review", branch: "nbf-1-fit", pulls: { [draft]: "open" } };
  const otherRepo = { key: "NBF-2", state: "started", status: "In Review", branch: "nbf-2", pulls: { [elsewhere]: "open" } };
  const merged = { key: "NBF-3", state: "started", status: "In Review", branch: "nbf-3", pulls: { "https://github.com/acme/nbl-ui-netbox/pull/13": "merged" } };
  const notStarted = { key: "NBF-4", state: "unstarted", status: "Todo", branch: "nbf-4", pulls: {} };
  const waiting = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "nbl-ui-netbox", blockers: [stackable, otherRepo, merged, notStarted], blockersDeclared: { "https://github.com/acme/nbl-ui-netbox/pull/13": { kind: "none" } } });
  assert.deepEqual(stackedOn(waiting, [waiting]), [], "the board starts no new stack (HEY-184)");
  assert.deepEqual(waitsOn(waiting, [waiting]).map((b) => b.key), ["NBF-1", "NBF-2", "NBF-4"], "NBF-1's open pull request holds the run for its merge; another repository's or no pull request holds it too; NBF-3's merged, so it holds nothing (A11-154)");
  const onlyStackable = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "nbl-ui-netbox", blockers: [stackable] });
  assert.equal(runStatus(onlyStackable, [onlyStackable]), "blocked", "a run not recorded as stacked waits for the open pull request to merge");
  assert.deepEqual(waitsOn(onlyStackable, [onlyStackable]).map((b) => b.key), ["NBF-1"]);
  const alreadyStacked = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "nbl-ui-netbox", blockers: [stackable], stackBase: { key: "NBF-1", repo: "nbl-ui-netbox", branch: "nbf-1-fit", sha: "a".repeat(40) } });
  assert.deepEqual(stackedOn(alreadyStacked, [alreadyStacked]), [{ key: "NBF-1", url: draft, repo: "nbl-ui-netbox", branch: "nbf-1-fit", head: null }], "a run recorded as stacked on it keeps its stack");
  assert.equal(runStatus(alreadyStacked, [alreadyStacked]), "queued", "and nothing holds it");
  const unplanned = run({ ticket: { key: "NBF-9" }, phase: "queued", blockers: [stackable] });
  assert.deepEqual([stackedOn(unplanned, [unplanned]), runStatus(unplanned, [unplanned])], [[], "blocked"], "a run with no planned repository never stacks");
  const unplannedStacked = run({ ticket: { key: "NBF-9" }, phase: "queued", blockers: [stackable], stackBase: { key: "NBF-1", repo: "nbl-ui-netbox", branch: "nbf-1-fit", sha: "a".repeat(40) } });
  assert.deepEqual(stackedOn(unplannedStacked, [unplannedStacked]), [], "nor does one recorded as stacked, once it has no repository to stack in");
  for (const state of ["canceled", "duplicate"]) {
    const gone = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "nbl-ui-netbox", blockers: [{ ...stackable, state }] });
    assert.deepEqual([stackedOn(gone, [gone]), runStatus(gone, [gone])], [[], "queued"], `a ${state} blocker is not stacked on and holds nothing: the run starts on the default branch (A11-497)`);
  }
  const noBranch = withoutKeys(stackable, "branch");
  const unbranched = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "nbl-ui-netbox", blockers: [noBranch] });
  assert.deepEqual([stackedOn(unbranched, [unbranched]), runStatus(unbranched, [unbranched])], [[], "blocked"], "a blocker whose branch is unknown cannot be built on");
  const finished = run({ ticket: { key: "NBF-9" }, phase: "finished", plannedRepo: "nbl-ui-netbox", blockers: [stackable] });
  assert.deepEqual(stackedOn(finished, [finished]), [], "a finished run is stacked on nothing any more");
  const done = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "nbl-ui-netbox", blockers: [{ ...stackable, state: "completed" }] });
  assert.deepEqual(stackedOn(done, [done]), [], "a blocker that is done is not stacked on: there is nothing to wait for");
  assert.equal(stackNote(stackedOn(alreadyStacked, [alreadyStacked])), "Stacked on NBF-1 #12");
  assert.equal(stackNote([{ key: "NBF-1", url: `${draft}/`, repo: "nbl-ui-netbox", branch: "b", head: null }]), "Stacked on NBF-1 #12", "a URL with a trailing slash keeps its number");
});

test("A11-77: a blocker the planner said to wait on to merge is never stacked on, holds the run until its pull requests merge, then lets it go", () => {
  const draft = "https://github.com/acme/nbl-ui-netbox/pull/12";
  const other = "https://github.com/acme/nbl-ui-netbox/pull/13";
  const stackable = { key: "NBF-1", state: "started", status: "In Review", branch: "nbf-1-fit", pulls: { [draft]: "open" } };
  const waiting = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "nbl-ui-netbox", waitMerged: ["NBF-1"], blockers: [stackable] });
  assert.deepEqual(stackedOn(waiting, [waiting]), [], "its open pull request is not stacked on");
  assert.deepEqual(waitsOn(waiting, [waiting]).map((b) => b.key), ["NBF-1"]);
  assert.equal(runStatus(waiting, [waiting]), "blocked");
  assert.equal(waitNote(waiting, [waiting]), "Waits for NBF-1 to merge");
  const landed = { ...waiting, blockers: [{ ...stackable, pulls: { [draft]: "merged" } }], blockersDeclared: { [draft]: { kind: "none" } } } as ViewEntry;
  assert.deepEqual(waitsOn(landed, [landed]), [], "its only pull request merged, though the tracker still has NBF-1 in review");
  assert.equal(runStatus(landed, [landed]), "queued", "the run starts once it has merged");
  assert.deepEqual(stackedOn(landed, [landed]), [], "and starts on the default branch: nothing to stack on, so the brief has no stack section");
  assert.equal(waitNote(landed, [landed]), null);
  const oneOpen = { ...waiting, blockers: [{ ...stackable, pulls: { [draft]: "merged", [other]: "open" } }] };
  assert.deepEqual(waitsOn(oneOpen, [oneOpen]).map((b) => b.key), ["NBF-1"], "one pull request merged and one still open holds the run");
  const closed = { ...waiting, blockers: [{ ...stackable, pulls: { [draft]: "closed" } }] };
  assert.deepEqual(waitsOn(closed, [closed]).map((b) => b.key), ["NBF-1"], "a pull request closed unmerged never lets it go");
  for (const state of ["canceled", "duplicate"]) {
    const gone = { ...waiting, blockers: [{ ...stackable, state, pulls: { [draft]: "open" } }] };
    assert.equal(runStatus(gone, [gone]), "queued", `a ${state} blocker lets go though the planner said to wait for it to merge, even with its pull request still open: it will never finish (A11-497)`);
  }
  const completed = { ...waiting, blockers: [{ ...stackable, state: "completed" }] };
  assert.equal(runStatus(completed, [completed]), "queued", "a blocker the tracker completed still lets go");
  const unmarked = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "nbl-ui-netbox", blockers: [{ ...stackable, pulls: { [draft]: "merged" } }], blockersDeclared: { [draft]: { kind: "none" } } });
  assert.deepEqual(waitsOn(unmarked, [unmarked]), [], "marked or not, a merged pull request lets the run go, whatever state its ticket is in (A11-154)");
  const mixed = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "nbl-ui-netbox", waitMerged: ["NBF-1"],
    blockers: [stackable, { key: "NBF-2", state: "started", status: "In Review", branch: "nbf-2", pulls: { [other]: "open" } }, { ...stackable, key: "NBF-3", branch: "nbf-3", pulls: {} }] });
  assert.deepEqual(stackedOn(mixed, [mixed]), [], "a blocker the planner did not mark is not stacked on either: the board starts no new stack (HEY-184)");
  assert.deepEqual(waitsOn(mixed, [mixed]).map((b) => b.key), ["NBF-1", "NBF-2", "NBF-3"], "it waits with the rest");
  const keptStack = { ...mixed, stackBase: { key: "NBF-2", repo: "nbl-ui-netbox", branch: "nbf-2", sha: "a".repeat(40) } } as ViewEntry;
  assert.deepEqual(stackedOn(keptStack, [keptStack]).map((b) => b.key), ["NBF-2"], "a run recorded as stacked on the unmarked blocker keeps its stack");
  assert.deepEqual(waitsOn(keptStack, [keptStack]).map((b) => b.key), ["NBF-1", "NBF-3"], "and one with no open pull request still waits");
  assert.equal(waitNote(keptStack, [keptStack]), "Waits for NBF-1 to merge", "the note names only the blocker the planner marked");
});

test("A11-116: a run is planned for its planner's repository, else its project's, and a planner's null falls back to the project's", () => {
  assert.equal(repoOf({ plannedRepo: "control", projectRepo: "agent-org" }), "control", "the planner names another: it wins");
  assert.equal(repoOf({ plannedRepo: null, projectRepo: "agent-org" }), "agent-org", "the planner names none: the project's is the default");
  assert.equal(repoOf({ projectRepo: "agent-org" }), "agent-org", "a ticket planned alone has the project's");
  assert.equal(repoOf({ projectRepo: null }), null, "a project with no repository leaves the worker to choose");
  assert.equal(repoOf({}), null);
});

test("A11-116: a run's row names the repository it works in, from its worktrees, its planner, or its project, and the worker chooses only when none names one", () => {
  assert.equal(repoLabel({ ticket: { key: "A" }, phase: "running", repos: ["agent-org"], projectRepo: "control" }), "agent-org", "the worktrees it made say most");
  assert.equal(repoLabel({ ticket: { key: "A" }, phase: "queued", plannedRepo: "control", projectRepo: "agent-org" }), "control (planned)");
  assert.equal(repoLabel({ ticket: { key: "A" }, phase: "queued", plannedRepo: null, projectRepo: "agent-org" }), "agent-org (from its project)", "a planner's null is the project's");
  assert.equal(repoLabel({ ticket: { key: "A" }, phase: "queued", projectRepo: null }), "the worker chooses the repo", "a project with no repository");
  assert.equal(repoLabel({ ticket: { key: "A" }, phase: "finished" }), "choosing a repo");
});

// A11-125: a queued run whose plan could not be downloaded is Blocked and says why, and is only removed, as any queued run is.
test("A11-125: a queued run whose plan could not be downloaded is Blocked, says why, and offers only Remove", () => {
  const stuck = run({ ticket: { key: "NBF-9" }, phase: "queued", pathsFailure: "the attachment link is gone" });
  assert.equal(runStatus(stuck, [stuck]), "blocked");
  assert.equal(waitNote(stuck, [stuck]), "Waits: its plan could not be downloaded (the attachment link is gone); the board asks again on every pass");
  assert.deepEqual(runActions(stuck), ["remove"]);
  const free = run({ ticket: { key: "NBF-8" }, phase: "queued" });
  assert.equal(runStatus(free, [free]), "queued", "a run whose plan is not yet asked for is not blocked by it");
  assert.equal(waitNote(free, [free]), null);
});

// A11-125: a queued run Blocked on an overlap, and on no ticket, is offered Start anyway; a run started past its overlap says so on its row.
test("A11-125: a queued run Blocked on an overlap is offered Start anyway beside Remove, and says what it overlapped once started anyway", () => {
  const holder = run({ ticket: { key: "NBF-1" }, phase: "running", paths: ["nbl-ui-netbox:src/pool.ts"] });
  const waiting = run({ ticket: { key: "NBF-2" }, phase: "queued", paths: ["nbl-ui-netbox:src/"] });
  assert.equal(runStatus(waiting, [holder, waiting]), "blocked");
  assert.deepEqual(runActions(waiting, undefined, [holder, waiting]), ["start-anyway", "remove"]);
  assert.match(START_ANYWAY_TITLE, /^Start this run now, beside the run that holds a path it shares/);
  const onBlocker = run({ ticket: { key: "NBF-3" }, phase: "queued", paths: ["nbl-ui-netbox:src/"], blockers: [{ key: "NBF-1", state: "started", status: "In Progress", pulls: {} }] });
  assert.deepEqual(runActions(onBlocker, undefined, [holder, onBlocker]), ["remove"], "a run blocked by a ticket is not offered it");
  const unplanned = run({ ticket: { key: "NBF-4" }, phase: "queued", pathsFailure: "the link is gone" });
  assert.deepEqual(runActions(unplanned, undefined, [unplanned]), ["remove"], "nor a run whose plan could not be read");
  assert.equal(overrideNote(waiting), null, "a run not started anyway says nothing");
  const started = run({ ticket: { key: "NBF-2" }, phase: "running", overlapOverride: { holder: "NBF-1", pull: "12", path: "src/pool.ts", at: 5 } });
  assert.equal(overrideNote(started), "Started anyway: it overlapped NBF-1 #12 on src/pool.ts; a person overrode the wait");
  const unread = run({ ticket: { key: "NBF-5" }, phase: "running", overlapOverride: { holder: "NBF-1", pull: null, path: null, at: 5 } });
  assert.equal(overrideNote(unread), "Started anyway: it overlapped NBF-1 before its changed files were read; a person overrode the wait");
});

test("HEY-184: a blocker whose branch is pushed with no pull request is waited for, not stacked on; a run recorded as stacked on it keeps its stack", () => {
  const head = "a".repeat(40);
  const pushed = { key: "NBF-1", state: "started", status: "In Progress", branch: "nbf-1-fit", head, pulls: {} };
  const waiting = run({ ticket: { key: "NBF-9" }, phase: "queued", projectRepo: "agent-org", blockers: [pushed] });
  assert.deepEqual(stackedOn(waiting, [waiting]), [], "the board starts no new stack, though the branch is pushed");
  assert.deepEqual(waitsOn(waiting, [waiting]).map((b) => b.key), ["NBF-1"], "the run waits for the blocker");
  assert.equal(runStatus(waiting, [waiting]), "blocked");
  const stacked = run({ ticket: { key: "NBF-9" }, phase: "queued", projectRepo: "agent-org", blockers: [pushed], stackBase: { key: "NBF-1", repo: "agent-org", branch: "nbf-1-fit", sha: head } });
  assert.deepEqual(stackedOn(stacked, [stacked]), [{ key: "NBF-1", url: null, repo: "agent-org", branch: "nbf-1-fit", head }], "a run recorded as stacked on it keeps its stack");
  assert.deepEqual(waitsOn(stacked, [stacked]), [], "its branch is pushed: nothing holds it");
  assert.equal(runStatus(stacked, [stacked]), "queued");
  assert.equal(stackNote(stackedOn(stacked, [stacked])), "Stacked on NBF-1 (branch `nbf-1-fit`, no pull request yet)");
  const planned = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "agent-org", projectRepo: null, blockers: [pushed], stackBase: { key: "NBF-1", repo: "agent-org", branch: "nbf-1-fit", sha: head } });
  assert.equal(runStatus(planned, [planned]), "queued", "a planned repository is enough, with no project default");
});

test("A11-116: a blocker not pushed, or in a run with no repository, holds the run, and the board says why; a canceled one holds nothing, and the card says so (A11-497)", () => {
  const stackable = { key: "NBF-1", state: "started", status: "In Progress", branch: "nbf-1-fit", pulls: {} };
  const waitingFor = (blocker: object, fields: Partial<ViewEntry> = {}) => run({ ticket: { key: "NBF-9" }, phase: "queued", projectRepo: "agent-org", blockers: [blocker as never], ...fields });
  const notPushed = waitingFor(stackable);
  assert.equal(runStatus(notPushed, [notPushed]), "blocked");
  assert.equal(waitNote(notPushed, [notPushed]), "Waits for NBF-1 to push its branch");
  const canceled = waitingFor({ ...stackable, state: "canceled", head: "b".repeat(40) });
  assert.equal(runStatus(canceled, [canceled]), "queued", "a canceled blocker holds nothing, and is not stacked on though its branch is pushed");
  assert.deepEqual([waitNote(canceled, [canceled]), stackedOn(canceled, [canceled])], [null, []], "it is no wait, and the run starts on the default branch");
  assert.equal(releasedNote(canceled), "Not waiting on NBF-1: it was canceled, so it will never finish");
  const duplicate = waitingFor({ ...stackable, state: "duplicate", head: "b".repeat(40) });
  assert.equal(waitNote(duplicate, [duplicate]), null);
  assert.equal(releasedNote(duplicate), "Not waiting on NBF-1: it was marked a duplicate, so it will never finish");
  assert.equal(releasedNote(notPushed), null, "a blocker that may still finish is no release");
  assert.equal(releasedNote({ ...canceled, phase: "running" }), null, "a run that started says nothing of the blockers it no longer waits for");
  const both = waitingFor({ ...stackable, state: "canceled" }, { blockers: [{ ...stackable, state: "canceled" }, { ...stackable, key: "NBF-2", branch: "nbf-2" }] as never });
  assert.deepEqual([waitNote(both, [both]), releasedNote(both)], ["Waits for NBF-2 to push its branch", "Not waiting on NBF-1: it was canceled, so it will never finish"], "a canceled blocker beside a live one: the card says both");
  const noRepo = waitingFor({ ...stackable, head: "b".repeat(40) }, { projectRepo: null });
  assert.equal(waitNote(noRepo, [noRepo]), "Waits for NBF-1: no repository is planned for this ticket, so it cannot stack");
  const merged = waitingFor({ ...stackable, pulls: { "https://github.com/acme/agent-org/pull/3": "merged" } }, { blockersDeclared: { "https://github.com/acme/agent-org/pull/3": { kind: "none" } } });
  assert.equal(waitNote(merged, [merged]), null, "its pull requests merged: nothing holds the run, though the tracker has NBF-1 In Progress (A11-154)");
  const marked = waitingFor({ ...stackable, head: "b".repeat(40) }, { waitMerged: ["NBF-1"] });
  assert.deepEqual(stackedOn(marked, [marked]), [], "a blocker the planner said to wait on to merge is never stacked on, pushed or not");
  assert.equal(waitNote(marked, [marked]), "Waits for NBF-1 to merge");
});

test("A11-150: the board says when a stacked run's blocker branch was merged in, will be, or conflicts with it", () => {
  const base = { key: "NBF-1", repo: "agent-org", branch: "nbf-1-fit", sha: "1111111aaaaaaaa" };
  assert.equal(rebaseNote(run({ phase: "finished" })), null, "a run stacked on nothing says nothing");
  assert.equal(rebaseNote(run({ phase: "finished", stackBase: base })), null, "a base that has not moved says nothing");
  assert.equal(rebaseNote(run({ phase: "running", stackBase: { ...base, seen: "2222222bbbbbbbb" } })), "Will have NBF-1 merged in when the worker stops");
  assert.equal(rebaseNote(run({ phase: "finished", stackBase: { ...base, seen: "2222222bbbbbbbb" } })), null, "a finished run is merged by the sweep, not noted");
  assert.equal(rebaseNote(run({ phase: "finished", stackBase: { ...base, sha: "2222222bbbbbbbb", merged: { from: base.sha, to: "2222222bbbbbbbb", at: 1 } } })),
    "Merged NBF-1 into the branch by atomaut (1111111 → 2222222)");
  assert.equal(rebaseNote(run({ phase: "finished", stackBase: { ...base, sha: "2222222bbbbbbbb", rebased: { from: base.sha, to: "2222222bbbbbbbb", at: 1 } } })),
    "Merged NBF-1 into the branch by atomaut (1111111 → 2222222)", "a record a rebase wrote reads as a merge");
  assert.equal(rebaseNote(run({ phase: "finished", stackBase: { ...base, conflict: { head: "2222222bbbbbbbb", files: ["src/pool.ts"] } } })),
    "Resolving a conflict with NBF-1 in pool.ts", "the conflict is named by its file, and the worker resolves it");
  assert.equal(rebaseNote(run({ phase: "running", stackBase: { ...base, conflict: { head: "2222222bbbbbbbb", files: ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts", "src/e.ts"] } } })),
    "Resolving a conflict with NBF-1 in a.ts, b.ts, c.ts and 2 more", "three files are named, then how many more");
  assert.equal(rebaseNote(run({ phase: "finished", handedBack: "The pull requests keep getting feedback", stackBase: { ...base, conflict: { head: "2222222bbbbbbbb", files: ["src/pool.ts"], capped: 3 } } })),
    "The board's 3 rounds are used up before the merge with NBF-1 was resolved: Respond to review starts another", "the cap is named, not the conflict, while the run is handed back");
  assert.equal(rebaseNote(run({ phase: "finished", stackBase: { ...base, conflict: { head: "2222222bbbbbbbb", files: ["src/pool.ts"], capped: 3 } } })), null,
    "a parked run at the cap has no Respond to review to name");
});

test("a pull request's repository is read from its GitHub URL, and anything else names none", () => {
  assert.equal(repoOfPull("https://github.com/acme/nbl-ui-netbox/pull/12"), "nbl-ui-netbox");
  assert.equal(repoOfPull("https://github.com/acme/nbl-ui-netbox/issues/12"), null);
  assert.equal(repoOfPull("https://gitlab.com/acme/nbl-ui-netbox/pull/12"), null);
});

test("a reviewed run is Published once a publish run posted it, and still Completed once its pull requests merge", () => {
  assert.equal(runStatus(shipped()), "ready-to-merge");
  assert.equal(runStatus(shipped({ published: { link: "https://slack/1" } })), "published");
  assert.equal(runStatus(shipped({ published: { link: null }, pullStates: { "https://github.com/x/a/pull/1": "merged" } })), "completed");
  assert.equal(runStatus(shipped({ handedBack: "keeps getting feedback" })), "needs-you", "the board stopped answering feedback on its own");
  assert.deepEqual(runActions(shipped()), ["respond", "talk", "dismiss"], "ready pull requests are answered, not approved again");
  assert.deepEqual(runActions(shipped({ published: { link: null } })), ["respond", "talk", "dismiss"]);
  assert.deepEqual(runActions(shipped({ handedBack: "keeps getting feedback" })), ["respond", "talk", "dismiss"], "a person's Respond to review lets the board carry on");
  assert.deepEqual(runActions(shipped({ outcome: { kind: "draft-pr", prs: [] } })), ["approve", "talk", "dismiss"], "Approve is for drafts");
});

test("only a run Ready to merge can be ticked for Publish: not one published, parked, awaiting review, or held by the publish run under way", () => {
  assert.equal(publishable(shipped()), true);
  assert.equal(publishable(shipped({ published: { link: null } })), false, "no double posting");
  assert.equal(publishable(shipped({ outcome: { kind: "draft-pr", prs: [] } })), false, "nothing reaches Slack before a person approved it");
  assert.equal(publishable(shipped({ workspace: "w1" })), false, "parked");
  assert.equal(publishable(shipped(), { keys: ["NBF-1"], phase: "running" }), false);
  assert.equal(publishable(shipped(), { keys: ["NBF-1"], phase: "finished", failure: "x" }), true, "a failed publish leaves it Ready to merge");
  assert.equal(publishLabel(2), "Publish selected (2)");
});

test("the publish run still to finish is posting only the runs it names", () => {
  for (const phase of ["queued", "starting", "running"]) assert.equal(isBeingPublished(shipped(), publishRun({ phase })), true, phase);
  assert.equal(isBeingPublished(shipped(), publishRun({ phase: "finished" })), false, "a finished publish run posts nothing");
  assert.equal(isBeingPublished(shipped({ ticket: { key: "NBF-2" } }), publishRun()), false, "a run it does not name");
  assert.equal(isBeingPublished(shipped(), undefined), false, "no publish run");
});

test("a run Ready to merge is shown as Publishing while the publish run posts it, and is Ready to merge, Published or Completed by what happens next", () => {
  assert.equal(shownStatus(shipped(), publishRun({ phase: "queued" })), "publishing", "from the press, before it starts");
  assert.equal(shownStatus(shipped(), publishRun({ phase: "starting" })), "publishing");
  assert.equal(shownStatus(shipped(), publishRun()), "publishing");
  assert.equal(shownStatus(shipped(), publishRun({ keys: ["NBF-2"] })), "ready-to-merge", "a run it does not post is as it was");
  assert.equal(shownStatus(shipped(), undefined), "ready-to-merge");
  assert.equal(shownStatus(shipped(), publishRun({ phase: "finished", failure: "no channel" })), "ready-to-merge", "a failed publish run leaves it Ready to merge");
  const done = shipped({ published: { link: "https://slack/1" } });
  assert.equal(shownStatus(done, publishRun({ phase: "finished" })), "published", "a publish run that posted it");
  assert.equal(shownStatus(done, publishRun()), "published", "a run already Published is never Publishing");
  const merged = shipped({ pullStates: { "https://github.com/x/a/pull/1": "merged" } });
  assert.equal(shownStatus(merged, publishRun()), "completed", "its pull requests merging settles it, whatever the publish run is doing");
  assert.equal(shownStatus(shipped({ handedBack: "keeps getting feedback" }), publishRun()), "needs-you", "a run handed to a person is theirs");
  assert.equal(shownStatus(shipped({ trackerState: "completed" }), publishRun()), "completed", "the tracker's word wins");
});

test("only a run Ready to merge is shown as Publishing: a draft, a live run and a failed one keep their own status", () => {
  const publish = publishRun();
  assert.equal(shownStatus(shipped({ outcome: { kind: "draft-pr", prs: [] } }), publish), "awaiting-review");
  assert.equal(shownStatus(shipped({ phase: "running", review: [{ url: "https://github.com/x/a/pull/1" }] }), publish), "reviewing", "a review round on a run being published");
  assert.equal(shownStatus(shipped({ phase: "queued" }), publish), "queued");
  assert.equal(shownStatus(shipped({ outcome: { kind: "crashed" } }), publish), "failed");
});

test("the run's own status is Ready to merge while it is Publishing: the pool and what a run offers go by it", () => {
  assert.equal(runStatus(shipped()), "ready-to-merge");
  assert.deepEqual(runActions(shipped()), ["respond", "talk", "dismiss"]);
  assert.equal(isWatched(shipped()), true, "the board still watches its pull requests");
});

test("Publishing is counted and filtered like every status, and a run keeps its own status without the publish run", () => {
  const second = shipped({ ticket: { key: "NBF-2" } });
  const third = shipped({ ticket: { key: "NBF-3" } });
  const publish = publishRun({ keys: ["NBF-1", "NBF-2"] });
  const counts = statusCounts([shipped(), second, third], publish);
  assert.deepEqual([counts.get("publishing"), counts.get("ready-to-merge")], [2, 1]);
  assert.deepEqual(runsShown([shipped(), second, third], "publishing", publish).map((e) => e.ticket.key), ["NBF-1", "NBF-2"]);
  assert.deepEqual(runsShown([shipped(), second, third], "ready-to-merge", publish).map((e) => e.ticket.key), ["NBF-3"]);
  assert.deepEqual([statusCounts([shipped()]).get("publishing"), statusCounts([shipped()]).get("ready-to-merge")], [0, 1]);
  assert.deepEqual(runsShown([shipped()], "publishing").map((e) => e.ticket.key), []);
});

test("every run the publish run posts links its terminal, in the machine's template, filled with the publish run's workspace and pane", () => {
  const template = "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal&key={key}";
  const publish = publishRun({ workspace: "w9", pane: "w9:p1" });
  assert.equal(publishTerminalLink(template, shipped(), publish), "http://127.0.0.1:7318/?ws=w9&pane=w9%3Ap1&view=terminal&key=NBF-1");
  assert.equal(publishTerminalLink(template, shipped({ ticket: { key: "NBF-2" } }), { ...publish, keys: ["NBF-1", "NBF-2"] }), "http://127.0.0.1:7318/?ws=w9&pane=w9%3Ap1&view=terminal&key=NBF-2", "each run's own key");
  assert.equal(publishTerminalLink(template, shipped({ ticket: { key: "NBF-2" } }), publish), null, "a run it does not post");
  assert.equal(publishTerminalLink(template, shipped({ published: { link: null } }), publish), null, "a run that does not show Publishing");
  assert.equal(publishTerminalLink(template, shipped({ phase: "running", review: [{ url: "https://github.com/x/a/pull/1" }] }), publish), null, "a review round has its own terminal");
  assert.equal(publishTerminalLink(template, shipped(), { ...publish, phase: "finished" }), null, "a publish run that ended");
  assert.equal(publishTerminalLink(template, shipped(), undefined), null, "no publish run");
  assert.equal(publishTerminalLink(null, shipped(), publish), null, "the machine serves no terminal");
  assert.equal(publishTerminalLink(template, shipped(), publishRun({ phase: "queued" })), null, "no pane until it starts");
  assert.equal(publishTerminalLink(template, shipped(), publishRun({ workspace: "w9" })), null, "a workspace without a pane");
});

test("A11-89: a run whose pull request conflicts is resumed when it is watched or parked on anything but a result, concluded or stopped run, with a pull request open", () => {
  const open = { url: "https://github.com/x/a/pull/1" };
  const parked = (outcome: Record<string, unknown>, fields: Partial<ViewEntry> = {}) => shipped({ outcome, review: [open], workspace: "w1", ...fields } as Partial<ViewEntry>);
  for (const outcome of [{ kind: "needs-human" }, { kind: "wrong-repo", where: "netbox" }, { kind: "no-outcome" }, { kind: "crashed" }]) {
    assert.equal(resumesOnConflict(parked(outcome)), true, `a parked ${outcome.kind} run`);
  }
  assert.equal(resumesOnConflict(parked({ kind: "needs-human", reason: "x" }, { workspace: undefined })), true, "a run that ended with its workspace closed");
  assert.equal(resumesOnConflict(shipped()), true, "a watched run");
  assert.equal(resumesOnConflict(parked({ kind: "stopped" })), false, "stopped is a person's act");
  assert.equal(resumesOnConflict(parked({ kind: "checked", reason: "nothing to do" })), false, "concluded");
  assert.equal(resumesOnConflict(parked({ kind: "planned" })), false, "a plan is concluded");
  assert.equal(resumesOnConflict(parked({ kind: "draft-pr", prs: [open] })), false, "a draft awaits a person's Approve");
  assert.equal(resumesOnConflict(parked({ kind: "needs-human", reason: "x" }, { trackerState: "completed" })), false, "the tracker completed the ticket");
  assert.equal(resumesOnConflict(parked({ kind: "needs-human", reason: "x" }, { trackerState: "canceled" })), false, "the tracker canceled the ticket");
  assert.equal(resumesOnConflict(parked({ kind: "needs-human", reason: "x" }, { pullStates: { [open.url]: "merged" } })), false, "its pull request merged");
  assert.equal(resumesOnConflict(parked({ kind: "needs-human", reason: "x" }, { pullStates: { [open.url]: "closed" } })), false, "its pull request closed");
  assert.equal(resumesOnConflict(parked({ kind: "needs-human", reason: "x" }, { review: [] })), false, "no pull request is open");
  assert.equal(resumesOnConflict({ ticket: { key: "NBF-1" }, phase: "running", review: [open] } as ViewEntry), false, "a live run is not finished");
});

test("the Board says a publish run is under way, or why it failed, and nothing once it published", () => {
  assert.equal(publishNote(undefined), null);
  assert.equal(publishNote({ keys: ["A", "B"], phase: "running" }), "Publishing 2 runs");
  assert.equal(publishNote({ keys: ["A"], phase: "finished", failure: "no channel" }), "Publishing 1 run failed: no channel");
  assert.equal(publishNote({ keys: ["A"], phase: "finished" }), null);
});

test("the board watches a run Ready to merge or Published with a pull request open, and no other", () => {
  assert.equal(isWatched(shipped()), true);
  assert.equal(isWatched(shipped({ published: { link: null } })), true);
  assert.equal(isWatched(shipped({ pullStates: { "https://github.com/x/a/pull/1": "closed" } })), false, "closed or merged pull requests are never watched");
  assert.equal(isWatched(shipped({ outcome: { kind: "draft-pr", prs: [{ url: "https://github.com/x/a/pull/1" }] } })), false, "awaiting a person's review");
  assert.equal(isWatched(shipped({ workspace: "w1" })), false, "parked");
  assert.equal(isWatched(shipped({ handedBack: "x" })), false, "handed to a person");
  assert.equal(isWatched(shipped({ outcome: { kind: "reviewed", prs: [] } })), false, "a run with no pull request has nothing to watch");
});

test("the connection shown is the one remembered while it is listed, this machine's otherwise, then the first, and every call goes under its prefix", () => {
  const connections = [{ name: "lab", kind: "https" as const }, { name: "work", kind: "local" as const }, { name: "personal", kind: "ssh" as const }];
  assert.deepEqual(chosenConnection(connections, "personal"), { name: "personal", kind: "ssh" });
  assert.deepEqual(chosenConnection(connections, "gone"), { name: "work", kind: "local" });
  assert.deepEqual(chosenConnection(connections, null), { name: "work", kind: "local" });
  assert.deepEqual(chosenConnection(connections.filter((c) => c.kind !== "local"), null), { name: "lab", kind: "https" }, "a machine with no instance of its own shows the first");
  assert.equal(chosenConnection([], null), null);
  assert.equal(apiBase(null), "");
  assert.equal(apiBase({ name: "work", kind: "local" }), "/c/work");
  assert.equal(apiBase({ name: "personal", kind: "ssh" }), "/c/personal");
  assert.equal(connectionLabel({ name: "work", kind: "local" }), "work (this machine)");
  assert.equal(connectionLabel({ name: "lab", kind: "https" }), "lab");
});

test("a link is kept only when it is an http or https address, so one a remote board sends can never run script in the page", () => {
  assert.equal(safeHref("https://linear.app/x/issue/NBF-1"), "https://linear.app/x/issue/NBF-1");
  assert.equal(safeHref("HTTP://127.0.0.1:7318/"), "HTTP://127.0.0.1:7318/");
  for (const bad of ["javascript:alert(1)", " javascript:alert(1)", "data:text/html,x", "//evil.example", null, undefined, 7]) assert.equal(safeHref(bad), "", String(bad));
});

test("a ready pull request run is awaiting review with no Approve, watched while its pull requests are open; a draft run keeps its Approve", () => {
  const pr = { repo: "nbl-ui-netbox", url: "https://github.com/x/nbl-ui-netbox/pull/1" };
  const ready = run({ outcome: { kind: "ready-pr", prs: [pr] } });
  assert.equal(runStatus(ready), "awaiting-review");
  assert.deepEqual(runActions(ready), ["respond", "talk", "dismiss"], "no Approve: the reviewer is the review; Respond answers its pull request's feedback (A11-154)");
  assert.equal(isWatched(ready), true, "its feedback is watched");
  assert.equal(isWatched(run({ outcome: { kind: "ready-pr", prs: [pr] }, pullStates: { [pr.url]: "closed" } })), false, "a closed one is not watched");
  const draft = run({ outcome: { kind: "draft-pr", prs: [pr] } });
  assert.deepEqual(runActions(draft), ["approve", "talk", "dismiss"], "POSITIVE CONTROL: a draft run is still approved");
  assert.equal(isWatched(draft), false);
});

test("a checked run is Checked, never Needs you: it finished with its reason, offers no Retry, and can be dismissed", () => {
  const checked = run({ outcome: { kind: "checked", reason: "the toast already shows on refresh" } as ViewEntry["outcome"] });
  assert.equal(runStatus(checked), "checked");
  assert.equal(HANDED_BACK.has("checked"), false, "nothing is asked of a person, so the pool does not park it");
  assert.deepEqual([...CONCLUDED], ["checked", "done", "planned"]);
  assert.equal(statusCounts([checked]).get("needs-you"), 0, "it is not counted in Needs you");
  assert.deepEqual(runsShown([checked], "checked").map((e) => e.ticket.key), ["NBF-1"]);
  assert.deepEqual(runActions(checked), ["dismiss"], "a second worker would check the same thing again, so it is not retried");
  assert.equal(runStatus({ ...checked, trackerState: "completed" }), "completed", "the tracker's word still wins");
  assert.equal(RUN_STATUSES.find(({ status }) => status === "checked")?.label, "Checked");
});

test("A11-91: a done run is Completed, never Needs you, offers no Retry, and the tracker's cancel still wins", () => {
  const done = run({ outcome: { kind: "done", reason: "every Done-when holds", evidence: ["npm test: 12 pass"] } as ViewEntry["outcome"] });
  assert.equal(runStatus(done), "completed");
  assert.equal(statusCounts([done]).get("needs-you"), 0, "it is not counted in Needs you");
  assert.deepEqual(runsShown([done], "completed").map((e) => e.ticket.key), ["NBF-1"]);
  assert.deepEqual(runActions(done), ["dismiss"], "the ticket is complete, so no worker is queued again");
  assert.equal(HANDED_BACK.has("done"), false, "nothing is asked of a person, so the pool does not park it");
  assert.equal(runStatus({ ...done, trackerState: "canceled" }), "cancelled", "a ticket the tracker canceled is cancelled, whatever the run ended in");
});
