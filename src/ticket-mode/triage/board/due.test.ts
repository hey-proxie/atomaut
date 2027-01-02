/**
 * HEY-675: which held notes wait for a verdict, and when a run is due over them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { HeldEntry, HeldGroup } from "../../board-filing/held/held.types.ts";
import type { TriageVerdict } from "../../queue-store/triage-runs.types.ts";
import { verdictOf } from "../triage.test.support.ts";
import type { Judgement } from "./due.test.types.ts";
import { dueReason, waitingIn } from "./due.ts";
import type { DueAsk } from "./due.types.ts";
import { TRIAGE_DEFAULTS } from "./setting.ts";

const NOW = Date.UTC(2027, 0, 1);
const HOUR = 60 * 60 * 1000;

const groupOf = (id: string, over: Partial<HeldGroup> = {}, runKey: string | null = "A11-1"): HeldGroup =>
  ({ id, title: id, why: "cap", escalation: null, since: NOW, members: [{ id, runKey, title: id }], ...over });

const judgedAs = (id: string, over: Judgement = {}): TriageVerdict => {
  const { secondLook, members = [id], ...judgement } = over;
  return { id, at: NOW, members, text: [], verdict: { ...verdictOf(id, judgement), ...(secondLook && { secondLook: { answer: secondLook, reason: "r" } }) } };
};

test("a person's, another board's, a gathered, a retried and the board's own items are not judged", () => {
  const groups = [groupOf("cap"), groupOf("full", { why: "tracker-full" }), groupOf("writer", { why: "writer" }), groupOf("page", { why: "one-page" }),
    groupOf("person", { why: "escalation" }), groupOf("moved", { why: "moved" }), groupOf("gathered", { why: "gathered" }), groupOf("retry", { why: "retry" }), groupOf("detector", {}, null)];
  assert.deepEqual(waitingIn(groups, [], NOW).fresh.map(({ id }) => id), ["cap", "full", "writer", "page"]);
});

test("a judged note waits again once it gained a finding, and a verdict whose note left the list is stale", () => {
  const grown = groupOf("grown", { members: [{ id: "grown", runKey: "A11-1", title: "a" }, { id: "new", runKey: "A11-2", title: "a" }] });
  const { fresh, unsettled, stale } = waitingIn([groupOf("same"), grown], [judgedAs("same"), judgedAs("grown"), judgedAs("gone")], NOW);
  assert.deepEqual([fresh.map(({ id }) => id), unsettled, stale], [["grown"], [], ["grown", "gone"]]);
});

test("only a closing verdict with no second look waits for one", () => {
  const verdicts = [judgedAs("closing", { verdict: "fixed", secondLook: "not-run" }), judgedAs("seen", { verdict: "fixed", secondLook: "agrees" }), judgedAs("filing", { secondLook: "not-run" })];
  const { fresh, unsettled } = waitingIn([groupOf("closing"), groupOf("seen"), groupOf("filing")], verdicts, NOW);
  assert.deepEqual([fresh, unsettled.map(({ id }) => id)], [[], ["closing"]]);
});

const entry = (id: string, hoursAgo: number, severity?: HeldEntry["severity"]): HeldEntry =>
  ({ id, title: id, runKey: "A11-1", why: "cap", escalation: null, since: NOW - hoursAgo * HOUR, ...(severity && { severity }) });

const due = (over: Partial<DueAsk> = {}) =>
  dueReason({ waiting: [groupOf("a")], entries: [entry("a", 1)], settings: { ...TRIAGE_DEFAULTS, heldNotes: 3 }, now: NOW, lastRun: null, idle: 0, ...over });

test("each start condition alone makes a run due, and none of them without an unjudged note", () => {
  assert.equal(due(), null);
  assert.equal(due({ entries: [entry("a", 13, "defect")] }), "a silent failure or defect has waited 13 h");
  assert.equal(due({ entries: [entry("a", 13, "silent-failure")] }), "a silent failure or defect has waited 13 h");
  assert.equal(due({ entries: [entry("a", 12, "defect")] }), null, "not over 12 hours");
  assert.equal(due({ entries: [entry("a", 13, "follow-up")] }), null);
  assert.equal(due({ entries: [entry("a", 1), entry("judged", 13, "defect")] }), null, "a judged note's age counts for nothing");
  assert.equal(due({ waiting: ["a", "b", "c"].map((id) => groupOf(id)) }), "3 notes are unjudged");
  assert.equal(due({ idle: 2 }), "2 places are idle and 1 notes are unjudged");
  assert.equal(due({ idle: 2, settings: { ...TRIAGE_DEFAULTS, whenIdle: false } }), null);
  assert.equal(due({ idle: 2, waiting: [] }), null);
});

const ranAt = (at: number): DueAsk["lastRun"] => ({ at, state: "done", due: "idle", notes: 1 });

test("only a run that finished, spent money and judged nothing holds the next for a day", () => {
  const found = { groups: [], refusedGroups: 0, closing: [], left: 1, unjudged: ["a"], failures: [], usd: 1, readerTokens: 0 };
  const after = (over: Partial<NonNullable<DueAsk["lastRun"]>>) => due({ idle: 2, lastRun: { ...ranAt(NOW - 4 * HOUR), found, ...over } as DueAsk["lastRun"] });
  assert.equal(after({}), null);
  assert.notEqual(after({ state: "stopped" }), null);
  assert.notEqual(after({ found: { ...found, usd: 0 } }), null);
  assert.notEqual(after({ notes: 2 }), null);
});

test("no run is due until the least time since the last start has passed", () => {
  assert.equal(due({ idle: 2, lastRun: ranAt(NOW - 4 * HOUR + 1) }), null);
  assert.notEqual(due({ idle: 2, lastRun: ranAt(NOW - 4 * HOUR) }), null);
});
