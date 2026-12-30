import assert from "node:assert/strict";
import { test } from "node:test";

import { type ChecksFile } from "../after-merge/checks.ts";
import { runnerPhrase } from "../after-merge/checks/runners.ts";
import { afterMergeChecks, ticketChecks } from "../queue-view/board-view.ts";
import { overlapWait } from "./overlap-hold.ts";
import { footprintOf } from "./overlap-hold/claims.ts";
import { runStatus, waitsOn } from "./pull-status-and-notes/status-and-holds.ts";
import { releasedNote, waitNote } from "./pull-status-and-notes/waits-text.ts";
import { holderOf, pulled, waitingOn } from "./view-entries-fixture.ts";
import { type ViewEntry } from "./view-types-and-filters.ts";

const STEP_PULL = "https://github.com/a11ign/agent-org/pull/1824";

const PLAN_PATHS = ["agent-org:src/", "agent-org:plugins/", "agent-org:data/gh-call-baseline.json"];

const STEP_3_FILES = ["plugins/github/reviews/reviews.ts", "src/ticket-mode/reviewer-port/reviewer-port.ts"];

/**
 * A11-160 as it stood: finished on step 3 with its pull request open, its plan's paths the whole nine steps'.
 * @param patch the fields that change this run from how it stood
 */
const stepThree = (patch: Partial<ViewEntry> = {}) => holderOf("A11-160", { phase: "finished", paths: PLAN_PATHS, partial: "step 3 of 9: reviews, checks and the verdict door", outcome: { kind: "ready-pr", prs: [pulled(STEP_PULL)] },
  pullFiles: { [STEP_PULL]: STEP_3_FILES }, ...patch });

function assertFileOutsideStepHeld(run: ViewEntry, file: string) {
  const waiting = waitingOn([`agent-org:${file}`], { ticket: { key: "A11-173" } });
  assert.equal(overlapWait(waiting, [run, waiting]), null, `${file} is another step's, or no step's: not held`);
  assert.equal(runStatus(waiting, [run, waiting]), "queued");
}

function assertFileOutsidePullHeld(run: ViewEntry, file: string) {
  const waiting = waitingOn([`agent-org:${file}`], { ticket: { key: file.includes("settle") ? "A11-173" : "A11-174" } });
  assert.equal(overlapWait(waiting, [run, waiting]), null, `${file}: the pull request does not touch it, so the chairman need not press Start`);
  assert.equal(waitNote(waiting, [run, waiting]), null);
}

test("A11-175: a finished step-3 run holds its step's paths and its pull request's files, not the plan's", () => {
  const run = stepThree({ stepPaths: { "2": ["agent-org:plugins/identity/"], "3": ["agent-org:plugins/github/", "agent-org:src/ticket-mode/reviewer-port/reviewer-port.ts"], "4": ["agent-org:src/ticket-port/"] } });
  assert.deepEqual(footprintOf(run), ["agent-org:plugins/github/", "agent-org:src/ticket-mode/reviewer-port/reviewer-port.ts", "agent-org:plugins/github/reviews/reviews.ts", "agent-org:src/ticket-mode/reviewer-port/reviewer-port.ts"]);
  for (const file of ["src/ticket-mode/pool-settle/pool-settle.ts", "src/ticket-mode/pane-screen/safety-prompt.ts", "plugins/identity/gh.ts", "src/ticket-port/port.types.ts"]) {
    assertFileOutsideStepHeld(run, file);
  }
  const sharing = waitingOn(["agent-org:plugins/github/pulls/pull-feedback.ts", "agent-org:plugins/github/reviews/reviews.ts"], { ticket: { key: "A11-173" } });
  assert.deepEqual(overlapWait(sharing, [run, sharing]), { key: "A11-160", pull: "1824", path: "plugins/github/pulls/pull-feedback.ts",
    overlaps: [{ path: "plugins/github/pulls/pull-feedback.ts", folderOf: "A11-160", folder: "plugins/github/" }, { path: "plugins/github/reviews/reviews.ts", folderOf: "A11-160", folder: "plugins/github/" }] }, "a file in its step's directory still holds");
  const touched = waitingOn(["agent-org:src/ticket-mode/reviewer-port/reviewer-port.ts", "agent-org:plugins/github/reviews/reviews.ts"], { ticket: { key: "A11-173" } });
  assert.equal(overlapWait(touched, [run, touched])?.key, "A11-160", "and so does a file its pull request changes");
});

test("A11-175: a step with no paths of its own holds only its open pull request's files, as A11-160's does, whose plan numbers its steps as table rows", () => {
  const run = stepThree();
  assert.deepEqual(footprintOf(run), ["agent-org:plugins/github/reviews/reviews.ts", "agent-org:src/ticket-mode/reviewer-port/reviewer-port.ts"], "no new read of its plan: its partial names the step, and its pull request is open");
  for (const file of ["src/ticket-mode/pool-settle/pool-settle.ts", "src/ticket-mode/pane-screen/safety-prompt.ts"]) {
    assertFileOutsidePullHeld(run, file);
  }
  const touching = waitingOn(["agent-org:src/ticket-mode/reviewer-port/reviewer-port.ts", "agent-org:plugins/github/reviews/reviews.ts"]);
  assert.deepEqual(overlapWait(touching, [run, touching]), { key: "A11-160", pull: "1824", path: "src/ticket-mode/reviewer-port/reviewer-port.ts",
    overlaps: [{ path: "src/ticket-mode/reviewer-port/reviewer-port.ts", folderOf: null, folder: null }, { path: "plugins/github/reviews/reviews.ts", folderOf: null, folder: null }] });
  const unread = stepThree({ pullFiles: undefined });
  assert.deepEqual(footprintOf(unread), [], "a pull request whose files are not read holds none by name");
  const waiting = waitingOn(["agent-org:src/ticket-mode/pool-settle/pool-settle.ts"]);
  assert.deepEqual(overlapWait(waiting, [unread, waiting]), { key: "A11-160", pull: "1824", path: null, overlaps: [] }, "but its repository is held until a watch reads them (A11-125)");
  const review = stepThree({ phase: "queued", review: [pulled(STEP_PULL)] });
  assert.deepEqual(footprintOf(review), footprintOf(run), "a review round of the step holds the same");
  const merged = stepThree({ pullStates: { [STEP_PULL]: "merged" } });
  assert.deepEqual(footprintOf(merged), PLAN_PATHS, "a step whose pull request is merged has none open: its footprint is the plan's, and it holds nothing since it is not holding (finished, no pull request open)");
  const mergedWaiting = waitingOn(["agent-org:src/ticket-mode/reviewer-port/reviewer-port.ts"]);
  assert.equal(overlapWait(mergedWaiting, [merged, mergedWaiting]), null);
});

test("A11-175: a review round on a step's open pull request holds that pull request's files, queued or running, and not the whole plan: the incident's A11-173 and A11-174 stay free while the round answers the reviewer", () => {
  const round = stepThree({ phase: "queued", review: [pulled(STEP_PULL)] });
  const running = stepThree({ phase: "running", review: [pulled(STEP_PULL)] });
  const files = ["agent-org:plugins/github/reviews/reviews.ts", "agent-org:src/ticket-mode/reviewer-port/reviewer-port.ts"];
  assert.deepEqual([footprintOf(round), footprintOf(running)], [files, files]);
  const waiting = waitingOn(["agent-org:src/ticket-mode/pool-settle/pool-settle.ts"], { ticket: { key: "A11-173" } });
  assert.equal(overlapWait(waiting, [running, waiting]), null);
});

test("A11-175: a running step with no paths and no pull request holds the whole plan, and so does a worker that is still going with a pull request open", () => {
  const running = holderOf("A11-160", { phase: "running", paths: PLAN_PATHS, steps: [{ step: 1, of: 9, prs: [] }, { step: 2, of: 9, prs: [] }] });
  assert.deepEqual(footprintOf(running), PLAN_PATHS, "step 3 is running and its files are unknown (A11-125)");
  const waiting = waitingOn(["agent-org:src/ticket-mode/pool-settle/pool-settle.ts"]);
  assert.equal(overlapWait(waiting, [running, waiting])?.key, "A11-160");
  const going = { ...running, outcome: { kind: "ready-pr", prs: [pulled(STEP_PULL)] } as ViewEntry["outcome"], pullFiles: { [STEP_PULL]: STEP_3_FILES } };
  assert.deepEqual(footprintOf(going), [...PLAN_PATHS, "agent-org:plugins/github/reviews/reviews.ts", "agent-org:src/ticket-mode/reviewer-port/reviewer-port.ts"], "its worker may push more files than the pull request has now");
  const single = holderOf("APP-1", { phase: "finished", paths: PLAN_PATHS, outcome: { kind: "ready-pr", prs: [pulled(STEP_PULL)] }, pullFiles: { [STEP_PULL]: STEP_3_FILES } });
  assert.deepEqual(footprintOf(single), [...PLAN_PATHS, "agent-org:plugins/github/reviews/reviews.ts", "agent-org:src/ticket-mode/reviewer-port/reviewer-port.ts"], "a run that is no step of a plan holds what it always held");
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
  const other = holderOf("A11-190", { phase: "running", paths: ["agent-org:src/ticket-mode/pool/pool.ts"] });
  assert.equal(overlapWait(later(), [other, later()]), null, "the whole plan's src/ would hold this run behind A11-190; its step 3 does not");
  const alike = holderOf("A11-191", { phase: "running", paths: ["agent-org:plugins/github/reviews/reviews.ts"] });
  assert.deepEqual(overlapWait(later(), [alike, later()]), { key: "A11-191", pull: null, path: "plugins/github/", overlaps: [{ path: "plugins/github/reviews/reviews.ts", folderOf: "A11-160", folder: "plugins/github/" }] }, "and a holder of its step's path still holds it");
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
  assert.deepEqual(afterMergeChecks(file, 10_000).map(({ owner }) => owner), ["run by an agent", "run by the board", "run by the session (retired)"]);
});

test("HEY-121: an open person check stored with owner Runner says it is run by the person, and the record is unchanged", () => {
  const record = { id: "A11-1#1", key: "A11-1", url: null, line: "Runner: person. Check the log.", owner: "Runner", runner: "person" as const, escalation: "legal", listedAt: 1, state: "open" as const };
  const file: ChecksFile = { checks: { "A11-1#1": record } };
  assert.deepEqual(afterMergeChecks(file, 10_000).map(({ owner }) => owner), ["run by the person"]);
  assert.equal(file.checks["A11-1#1"].owner, "Runner", "the stored check is not rewritten");
});

test("HEY-25: a ticket's checks carry why no run holds them", () => {
  const base = { key: "A11-1", url: null, line: "x", owner: null, listedAt: 1, state: "open" as const, runner: "agent" as const };
  const file: ChecksFile = { checks: { "A11-1#1": { ...base, id: "A11-1#1", waitingFor: "release" }, "A11-1#2": { ...base, id: "A11-1#2" } } };
  assert.deepEqual(ticketChecks(file, "A11-1").map(({ waitingFor }) => waitingFor), ["release", undefined]);
});

/** A check `id` waiting on its work, holding what `work` adds. */
const awaiting = (id: string, work: Record<string, unknown>) => ({ id, key: "A11-1", url: null, line: "l", owner: null, runner: "ticket" as const, listedAt: 1, state: "open" as const, work: { title: "Record it", why: "not shown", from: "plan" as const, ...work } });

test("HEY-470: Run detail holds a check's work: its title, and the request, tickets and finished ticket it has", () => {
  const file = { checks: { "A11-1#1": awaiting("A11-1#1", {}), "A11-1#2": awaiting("A11-1#2", { request: "f1", tickets: ["N-1"], doneBy: "N-1" }) } };
  assert.deepEqual(ticketChecks(file, "A11-1").map(({ work }) => work), [{ title: "Record it" }, { title: "Record it", request: "f1", tickets: ["N-1"], doneBy: "N-1" }]);
  assert.equal(runnerPhrase("ticket"), "answered by a follow-up ticket");
});
