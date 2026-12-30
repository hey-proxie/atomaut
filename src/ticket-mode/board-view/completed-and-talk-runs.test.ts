import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { type ChecksFile, closeCheck, decideFollowUp, emptyChecks } from "../after-merge/checks.ts";
import { seedChecks } from "../after-merge/checks/seeding.ts";
import { afterMergeChecks, ticketChecks } from "../queue-view/board-view.ts";
import { runActions } from "./pull-status-and-notes/run-actions.ts";
import { runStatus } from "./pull-status-and-notes/status-and-holds.ts";
import { reasonOf } from "./run-reason.ts";
import { sharedRunNote, terminalTab } from "./run-view/run-terminal.ts";
import { PLUGIN_PR, READ, run, STEP_PR } from "./view-entries-fixture.ts";
import { type ViewEntry } from "./view-types-and-filters.ts";

const parked = (key: string, fields: Partial<ViewEntry> = {}): ViewEntry => ({ ticket: { key }, phase: "finished", batch: "b0-0", workspace: "w1", pane: "w1:p1", outcome: { kind: "needs-human" }, ...fields });
const talking = (key: string): ViewEntry => ({ ticket: { key }, phase: "running", talk: true, batch: "b0-0", workspace: "w5", pane: "w5:p1" });
const card = (key: string, batch?: string): ViewEntry => ({ ticket: { key }, phase: "running", ...(batch && { batch }) });
const planned = (line: string, escalation: string) => ({ line, runner: "person" as const, escalation, evidence: "the person's word" });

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
  const entries = [parked("NBF-2"), parked("NBF-3"), parked("NBF-4"), { ticket: { key: "NBF-1" }, phase: "queued" }, parked("NBF-5", { batch: "b9-9", workspace: "w9" })];
  assert.equal(sharedRunNote(entries[0], entries), "Planned together with NBF-3, NBF-4: answer in the batch's terminal");
  assert.equal(sharedRunNote(entries[2], entries), "Planned together with NBF-2, NBF-3: answer in the batch's terminal");
  assert.equal(sharedRunNote(entries[3], entries), null, "a ticket that left the batch with its plan");
  assert.equal(sharedRunNote(entries[4], entries), null, "alone on its pane");
  assert.equal(sharedRunNote(parked("NBF-2", { workspace: undefined, pane: undefined }), entries), null, "its pane is closed: nothing to answer in");
  assert.equal(sharedRunNote({ ...entries[0], phase: "running" }, entries), null, "still planning: nobody is asked anything");
  assert.equal(sharedRunNote(talking("NBF-2"), [talking("NBF-2"), talking("NBF-3")]), "Planned together with NBF-3: answer in the batch's terminal", "a batch's talk session too");
});

test("A11-171: every card of a batch, and every press of Talk, names the same terminal tab", () => {
  assert.equal(terminalTab(card("NBF-2", "b0-0")), terminalTab(card("NBF-3", "b0-0")));
  assert.notEqual(terminalTab(card("NBF-2")), terminalTab(card("NBF-3")));
  assert.equal(terminalTab(card("NBF-2")), "terminal-NBF-2");
});

const ATOMAUT_PR = "https://github.com/a11ign/agent-org/pull/1815";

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
  assert.equal(reasonOf({ ...listed, afterMerge: [present(listed.afterMerge, "the after-merge lines of the listed run")[0]] }).line, "completed: a11ign/agent-org #1811 merged; 1 after-merge check listed");
});

test("A11-302: the After-merge checks list is the person's own: the open checks that wait on them for an item of the escalation list, and the failed ones they closed with no follow-up, oldest first", () => {
  const url = "https://linear.app/a11ign/issue/A11-145";
  const runs = [
    { ticket: { key: "A11-145", url }, finishedAt: 2000, afterMerge: [{ line: "the laptop run shows 3 of 3. The chairman, after merge.", owner: "The chairman" }, { line: "a second check", owner: null }] },
    { ticket: { key: "A11-150" }, finishedAt: 1000, afterMerge: [{ line: "The release manager: a live check", owner: null }] },
    { ticket: { key: "A11-146" } },
  ];
  const seeded = seedChecks(emptyChecks(), runs, { now: 9000, planned: new Map([
    ["A11-150", [planned("The release manager: a live check", "outward")]],
    ["A11-145", [planned("the laptop run shows 3 of 3. The chairman, after merge.", "legal"), planned("a second check", "access")]],
  ]) });
  assert.deepEqual(afterMergeChecks(seeded, 10_000), [
    { id: "A11-150#1", key: "A11-150", url: null, line: "The release manager: a live check", runner: "person", listedAt: 1000, state: "open", owner: "The release manager", followUpText: null, needsYou: "outward-facing", overdue: false, parkable: true },
    { id: "A11-145#1", key: "A11-145", url, line: "the laptop run shows 3 of 3. The chairman, after merge.", runner: "person", listedAt: 2000, state: "open", owner: "The chairman", followUpText: null, needsYou: "legal or licensing", overdue: false, parkable: true },
    { id: "A11-145#2", key: "A11-145", url, line: "a second check", runner: "person", listedAt: 2000, state: "open", owner: "run by the person", followUpText: null, needsYou: "money, access or security", overdue: false, parkable: true },
  ], "oldest first, with its runner where the line names no one; a run with none adds none");
  const close = (file: ChecksFile, id: string, result: "passed" | "failed") => {
    const closed = closeCheck(file, id, { request: { result, evidence: "seen on the board", by: "person" }, now: 10_000 });
    assert.ok(closed.ok);
    return closed.file;
  };
  const failed = close(close(seeded, "A11-150#1", "passed"), "A11-145#2", "failed");
  assert.deepEqual(afterMergeChecks(failed, 10_000).map(({ id, state }) => [id, state]), [["A11-145#1", "open"], ["A11-145#2", "failed"]], "a passed check leaves; a failed one stays until its follow-up is decided");
  assert.match(afterMergeChecks(failed, 10_000)[1].followUpText ?? "", /^Follow-up to A11-145: its after-merge check failed\./);
  const decided = decideFollowUp(failed, "A11-145#2", null);
  assert.ok(decided.ok);
  assert.deepEqual(afterMergeChecks(decided.file, 10_000).map(({ id }) => id), ["A11-145#1"], "a decided follow-up takes the failed check off the list");
  assert.deepEqual(afterMergeChecks(emptyChecks(), 10_000), []);
});

test("A11-302: a failure the person (or, before A11-302, their session) closed with no follow-up stays on the person's list, and one the org closed does not", () => {
  const base = { id: "A11-1#1", key: "A11-1", url: null, line: "x", owner: null, runner: "agent" as const, listedAt: 1, state: "failed" as const, result: "seen", closedAt: 2 };
  const file: ChecksFile = { checks: Object.fromEntries([{ ...base, closedBy: "session" as const, runner: "session" as const }, { ...base, id: "A11-2#1", closedBy: "person" as const }, { ...base, id: "A11-3#1", closedBy: "agent" as const }, { ...base, id: "A11-4#1", closedBy: "board" as const }].map((one) => [one.id, one])) };
  assert.deepEqual(afterMergeChecks(file, 10_000).map(({ id }) => id), ["A11-1#1", "A11-2#1"]);
});

test("A11-302: the person's list shows no board or agent check, however old, and a ticket's checks of every runner are its Run detail's", () => {
  const runs = [{ ticket: { key: "A11-145" }, finishedAt: 1000, afterMerge: [{ line: "one", owner: null }, { line: "two", owner: null }, { line: "three", owner: null }, { line: "four", owner: "The chairman" }] }];
  const seeded = seedChecks(emptyChecks(), runs, { now: 9000, planned: new Map([["A11-145", [
    { line: "one", runner: "board" as const, observe: { kind: "wake" as const }, evidence: "x" }, { line: "two", runner: "agent" as const, evidence: "x" }, { line: "three", runner: "person" as const, escalation: "legal", evidence: "x" },
  ]]]) });
  const file: ChecksFile = { checks: { ...seeded.checks, "A11-145#5": { ...seeded.checks["A11-145#1"], id: "A11-145#5", runner: "session" } } };
  assert.deepEqual(afterMergeChecks(file, 10_000).map(({ id }) => id), ["A11-145#3"], "only the one that waits on the person for an item of the list");
  assert.deepEqual(ticketChecks(file, "A11-145").map(({ id, runner, state, watching }) => [id, runner, state, watching]), [
    ["A11-145#1", "board", "open", "the board waking a run on its declared wait"], ["A11-145#2", "agent", "open", null], ["A11-145#3", "person", "open", null], ["A11-145#4", "agent", "open", null], ["A11-145#5", "session", "open", "the board waking a run on its declared wait"],
  ], "the Run detail lists every check of the ticket, whoever runs it");
  assert.deepEqual(ticketChecks(file, "A11-999"), []);
});
