/** HEY-694: which pull requests a round is for, from the words it is queued with. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { blockRoundLine } from "../../board-view/pull-reviews/stale-block.ts";
import { approvedAt, CONTROL, EMULATOR, entryIn, finishedRun, inPhase, KEY, roundEnded, unapprovedAt } from "../../merge-holds/round-scope-fixture.ts";
import { keptPullRound } from "../../pool-base-merge/pool-base-merge/conflict-round.ts";
import { retry } from "../person-actions/queue-retry.ts";
import { replace } from "../queue-entries-and-outcomes.ts";
import { talkRound } from "../queue-entries-and-outcomes/resumed-rounds.ts";
import { feedbackRound, finish, respond } from "../queue-transitions.ts";
import { standoffRound } from "../review/queue-standoff.ts";
import { ticketTextRead } from "../ticket-reads/queue-held-text.ts";
import { capDecided, capPlannerRound } from "./queue-cap.ts";
import { decisionsRound } from "./queue-decisions.ts";
import { pullsNamedIn } from "./round-scope.ts";

const HEADS = { [EMULATOR]: approvedAt("e1"), [CONTROL]: unapprovedAt("c1") };
const ABOUT_CONTROL = { spares: { [EMULATOR]: "e1" }, unapproved: { [CONTROL]: "c1" } };
const FOR_ALL = { spares: {}, unapproved: { [CONTROL]: "c1" } };
const ended = () => finishedRun([EMULATOR, CONTROL], HEADS);
const named = (text: string) => pullsNamedIn(text, [EMULATOR, CONTROL]);

test("HEY-694: a pull request is named by its address, its repository and number, or its number", () => {
  for (const text of [CONTROL, `see ${CONTROL}.`, "a11ign/control#300", "a11ign/control #300", "control#300", "Control #300", "Conflict 2 on #300:"]) {
    assert.deepEqual(named(text), [CONTROL], text);
  }
  assert.deepEqual(named("a11ign/announcement-emulator #552 and control#300"), [EMULATOR, CONTROL]);
});

test("HEY-694: another number, or another repository's pull request with that number, is not it", () => {
  for (const text of ["https://github.com/a11ign/control/pull/30", "#30", "#3000", `${CONTROL}1`, "announcement-emulator#300", "no pull request"]) {
    assert.deepEqual(named(text), [], text);
  }
});

test("HEY-694: a bare number names every pull request of the run with that number", () => {
  const twin = "https://github.com/a11ign/toolchain/pull/300";
  assert.deepEqual(pullsNamedIn("#300", [CONTROL, twin]), [CONTROL, twin]);
  assert.deepEqual(pullsNamedIn("toolchain#300", [CONTROL, twin]), [twin]);
});

test("HEY-694: a feedback round spares the pull requests its words do not name, and knows which of its own are not approved", () => {
  const queued = feedbackRound(ended(), KEY, { feedback: blockRoundLine({ url: CONTROL, head: "c1" } as Parameters<typeof blockRoundLine>[0]), now: 2, heads: undefined });
  assert.deepEqual(entryIn(queued).roundScope, ABOUT_CONTROL);
});

test("HEY-694: words that name no pull request of the run spare none", () => {
  const queued = feedbackRound(ended(), KEY, { feedback: "look again", now: 2, heads: undefined });
  assert.deepEqual(entryIn(queued).roundScope, FOR_ALL);
});

test("HEY-694: a pull request the watch has not read is never spared", () => {
  const queued = feedbackRound(finishedRun([EMULATOR, CONTROL], { [CONTROL]: unapprovedAt("c1") }), KEY, { feedback: CONTROL, now: 2, heads: undefined });
  assert.deepEqual(entryIn(queued).roundScope, { spares: {}, unapproved: { [CONTROL]: "c1" } });
});

/** What the round for the Decisions line `line` on the ended run holds. */
const scopeFor = (line: string) => entryIn(decisionsRound(ended(), KEY, { added: [line], now: 2 })).roundScope;

test("HEY-694: a Decision holds what it names, and everything when it names none or another ticket's", () => {
  assert.deepEqual(scopeFor("change control#300"), ABOUT_CONTROL);
  assert.deepEqual(scopeFor("control#300 and announcement-emulator#552"), FOR_ALL);
  assert.deepEqual(scopeFor("rename the option"), FOR_ALL);
  assert.deepEqual(scopeFor("as control#12 did"), FOR_ALL);
});

test("HEY-694: a Decision that joins a queued round ends the sparing of what it names, or of all", () => {
  const queued = feedbackRound(ended(), KEY, { feedback: CONTROL, now: 2, heads: undefined });
  const joined = (line: string) => entryIn(decisionsRound(queued, KEY, { added: [line], now: 3 })).roundScope;
  assert.deepEqual(joined("about #300 again"), ABOUT_CONTROL);
  assert.deepEqual(joined("about #552"), FOR_ALL);
  assert.deepEqual(joined("rename the option"), FOR_ALL);
});

test("HEY-694: a conflict round on a kept pull request, a stand-off and the cap's planner spare the others", () => {
  const conflict = keptPullRound(ended(), KEY, { pulls: [{ repo: "control", url: CONTROL }], feedback: "merge main", now: 2, on: { [CONTROL]: { base: "b" } } });
  assert.deepEqual(entryIn(conflict).roundScope, ABOUT_CONTROL);
  const disputed = { ...entryIn(ended()), standoff: { url: CONTROL, head: "c1", review: null, reasons: "r", reply: null, decisions: null, stage: "open" as const } };
  const standoff = standoffRound({ ...ended(), entries: [disputed] }, KEY, { stage: "worker", feedback: "the account", now: 2 });
  assert.deepEqual(entryIn(standoff).roundScope, ABOUT_CONTROL);
  const planner = capPlannerRound(ended(), entryIn(ended()), { feedback: CONTROL, now: 2 });
  assert.deepEqual(entryIn(planner).roundScope, ABOUT_CONTROL);
});

test("HEY-694: the round after the cap's decision keeps what the planner's round spared, though no watch has read the heads since", () => {
  const planner = capPlannerRound(ended(), entryIn(ended()), { feedback: CONTROL, now: 2 });
  const decided = capDecided(roundEnded(planner, [EMULATOR, CONTROL], 3), KEY, { decision: { decision: "round", reason: "go on" }, now: 4 });
  assert.deepEqual(entryIn(decided).roundScope, ABOUT_CONTROL);
});

const DECIDED = "## Decisions\n\n* **Decision:** squash them.";

test("HEY-694: a Decision added while a round runs widens it to what it names, or to all when it names none", () => {
  const running = inPhase(feedbackRound(ended(), KEY, { feedback: CONTROL, now: 2, heads: undefined }), "running");
  const readWith = (line: string) => entryIn(ticketTextRead(running, KEY, { description: `${DECIDED}\n* **Decision:** ${line}`, updatedAt: null })).roundScope?.spares;
  assert.deepEqual(readWith("rebase control#300."), { [EMULATOR]: "e1" });
  assert.deepEqual(readWith("rebase announcement-emulator#552."), {});
  assert.deepEqual(readWith("rebase both."), {});
});

test("HEY-694: a retried round keeps its record, and a Respond holds every pull request", () => {
  const queued = feedbackRound(ended(), KEY, { feedback: CONTROL, now: 2, heads: undefined });
  const crashed = finish(inPhase(queued, "running"), KEY, { outcome: { kind: "crashed", reason: "r" }, now: 3 });
  const retried = retry(crashed, KEY, { now: 4 });
  assert.deepEqual(entryIn(retried).roundScope, ABOUT_CONTROL);
  const answered = respond(ended(), KEY, { now: 2 });
  assert.equal(entryIn(answered).roundScope, undefined);
});

test("HEY-694: a Decision already read does not widen the round again, and a run that is over or has no record is left as it is", () => {
  const first = `${DECIDED}\n* **Decision:** rebase announcement-emulator#552.`;
  const queued = feedbackRound(ended(), KEY, { feedback: CONTROL, now: 2, heads: undefined });
  const known = replace(queued, KEY, (entry) => ({ ...entry, ticket: { ...entry.ticket, description: first } }));
  const later = { description: `${first}\n* **Decision:** rebase control#300.`, updatedAt: null };
  const read = ticketTextRead(known, KEY, later);
  assert.deepEqual(entryIn(read).roundScope?.spares, { [EMULATOR]: "e1" });
  const over = replace(known, KEY, (entry) => ({ ...entry, phase: "finished" as const }));
  const readOver = ticketTextRead(over, KEY, { description: "## Decisions\n\n* **Decision:** both.", updatedAt: null });
  assert.deepEqual(entryIn(readOver).roundScope, ABOUT_CONTROL);
  const readEnded = ticketTextRead(ended(), KEY, later);
  assert.equal(entryIn(readEnded).roundScope, undefined);
});

test("HEY-694: a talk session on a run keeps its round's record", () => {
  const queued = feedbackRound(ended(), KEY, { feedback: CONTROL, now: 2, heads: undefined });
  const crashed = finish(inPhase(queued, "running"), KEY, { outcome: { kind: "crashed", reason: "r" }, now: 3 });
  const entry = entryIn(crashed);
  assert.deepEqual(talkRound(entry, 4).roundScope, ABOUT_CONTROL);
});
