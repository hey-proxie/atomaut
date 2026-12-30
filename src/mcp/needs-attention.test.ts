import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../lib/present.ts";
import { testEach } from "../lib/test-each.ts";
import { groupHeld } from "../ticket-mode/board-filing/held/held.ts";
import type { HeldEntry } from "../ticket-mode/board-filing/held/held.types.ts";
import { REAL_HELD } from "../ticket-mode/board-filing/held/held-titles.test.support.ts";
import type { FilingGroupView, FilingsView } from "../ticket-mode/board-filing/route.types.ts";
import type { BoardSignal } from "../ticket-mode/board-signals/store.types.ts";
import type { PullHead, ViewEntry } from "../ticket-mode/board-view/view-types-and-filters.ts";
import type { WatchdogReason } from "../ticket-mode/instance-health/watchdog-record.types.ts";
import { trustSentence } from "../ticket-mode/pane-screen/safety-prompt/trust.ts";
import { defectSentence } from "../ticket-mode/run-environment/trust-defect.ts";
import { ATTENTION_LANES } from "./attention/lanes.ts";
import { STUCK_MINUTES } from "./attention/stuck-limit.ts";
import { A11_231, A11_232, A11_256, A11_256_ASK, GATE_NOTE, healthOf, HOUR, MINUTE, NOW, PR_2017, PR_2017_RUN, queueOf, REAL_CASES } from "./board/board-cases.test.support.ts";
import { attentionItems } from "./needs-attention.ts";
import type { LanedItem } from "./needs-attention.types.ts";

const quiet = healthOf({});

test("A11-256: a session ask the run has waited 14 hours on is listed first, with the tool that answers it", () => {
  const items = attentionItems({ asks: [A11_256_ASK], queue: queueOf([A11_256]), health: quiet }, NOW);
  assert.deepEqual(items, [{ kind: "session-ask", key: "A11-256", ask: A11_256_ASK.ask, reason: `waits on your session: ${A11_256_ASK.ask}`, since: NOW - 14 * HOUR,
    act: "answer_session_ask(key: \"A11-256\", result: \"<what you saw>\") once you have run it", lane: "needs-you" }]);
});

test("A11-231: a crashed run whose ticket is not done is listed with the ticket it holds, A11-232, and retry names it", () => {
  const items = attentionItems({ asks: [], queue: queueOf([A11_231, A11_232]), health: quiet }, NOW);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, "crashed");
  assert.equal(items[0].key, "A11-231");
  assert.equal(items[0].reason, "A11-232 waits on A11-231, which crashed; a person retries it");
  assert.equal(items[0].act, "retry(key: \"A11-231\")");
});

test("a crashed run whose ticket is Done, or whose ticket has a run at work again, is not listed", () => {
  const done = { ...A11_231, trackerState: "completed" };
  const rerun: ViewEntry = { ...A11_231, phase: "running", outcome: undefined, finishedAt: undefined };
  assert.deepEqual(attentionItems({ asks: [], queue: queueOf([done, A11_232]), health: quiet }, NOW), []);
  assert.deepEqual(attentionItems({ asks: [], queue: queueOf([A11_231, rerun]), health: quiet }, NOW).filter(({ kind }) => kind === "crashed"), []);
});

test("#2017: an approved, green pull request BLOCKED behind a cancelled gate run is listed in the board's words", () => {
  const items = attentionItems({ asks: [], queue: queueOf([PR_2017_RUN]), health: quiet }, NOW);
  assert.equal(items.length, 1);
  const { kind, key, reason, since } = items[0];
  assert.deepEqual({ kind, key, reason, since }, { kind: "not-merging", key: "A11-390", reason: GATE_NOTE, since: NOW - 3 * HOUR });
  assert.equal(items[0].act, "respond(key: \"A11-390\") to start a round on it");
});

test("a stuck pull request the board has already put to a person (its mergeNote) names no board action", () => {
  const noted: ViewEntry = { ...PR_2017_RUN, mergeNote: "Escalation access: a11ign/agent-org #2017 has been approved for more than 60 minutes and is not merging: a person decides" };
  const item = attentionItems({ asks: [], queue: queueOf([noted]), health: quiet }, NOW).find(({ kind }) => kind === "not-merging");
  assert.ok(item);
  assert.match(item.act, /^no board action: Escalation access: .*a person decides$/);
});

test("an approved pull request out of the merge queue is listed only past 20 minutes, and respond acts on it before the hour", () => {
  const at = (minutes: number): ViewEntry => ({ ...PR_2017_RUN, cancelledRerunStopped: undefined,
    pullHeads: { [PR_2017]: { ...present(PR_2017_RUN.pullHeads, "the pull request heads of the PR 2017 run")[PR_2017], unmergedSince: NOW - minutes * MINUTE, notMerging: "auto-merge is on, but it is not in the merge queue" } } });
  const queue = queueOf([at(STUCK_MINUTES - 1)]);
  assert.deepEqual(attentionItems({ asks: [], queue, health: quiet }, NOW), []);
  const [item] = attentionItems({ asks: [], queue: queueOf([at(STUCK_MINUTES + 5)]), health: quiet }, NOW);
  assert.equal(item.kind, "not-merging");
  assert.equal(item.reason, "Approved, not merging: a11ign/agent-org #2017 at 2f3f57e1, auto-merge is on, but it is not in the merge queue");
  assert.equal(item.act, "respond(key: \"A11-390\") to start a round on it");
});

test("the real cases together come back most urgent first: the session ask, the crash, the stuck merge", () => {
  const items = attentionItems({ asks: [A11_256_ASK], queue: queueOf(REAL_CASES), health: quiet }, NOW);
  assert.deepEqual(items.map(({ kind, key }) => `${kind} ${key}`), ["session-ask A11-256", "crashed A11-231", "not-merging A11-390"]);
});

const NEEDS_YOU: ViewEntry = { ticket: { key: "A11-500", url: "u", branch: "b" }, phase: "finished", trackerState: "started", finishedAt: NOW - 2 * HOUR,
  outcome: { kind: "needs-human", reason: "Which retention period: 30 or 90 days?" } };
const CONFLICT_URL = "https://github.com/a11ign/agent-org/pull/1933";
const CONFLICTING: ViewEntry = { ticket: { key: "A11-501", url: "u", branch: "b" }, phase: "finished", trackerState: "started", finishedAt: NOW - HOUR,
  outcome: { kind: "ready-pr", prs: [{ url: CONFLICT_URL }] }, pullStates: { [CONFLICT_URL]: "open" }, pullHeads: { [CONFLICT_URL]: { head: "aa", approved: false, conflict: { base: "main" } } } };
const RED_URL = "https://github.com/a11ign/agent-org/pull/1950";
const RED: ViewEntry = { ticket: { key: "A11-502", url: "u", branch: "b" }, phase: "finished", trackerState: "started", finishedAt: NOW - HOUR,
  outcome: { kind: "ready-pr", prs: [{ url: RED_URL }] }, pullStates: { [RED_URL]: "open" }, pullHeads: { [RED_URL]: { head: "bb", approved: false, red: ["suite (3)"], pending: [] } } };
const QUEUED: ViewEntry = { ticket: { key: "A11-503", url: "u", branch: "b" }, phase: "queued", queuedAt: NOW - HOUR };

testEach("each other kind is listed with its reason and the tool that acts on it", [
  { name: "a Needs-you card", entries: [NEEDS_YOU], health: quiet, kind: "needs-you", reason: /Which retention period/, act: /then retry\(key: "A11-500"\); or dismiss\(key: "A11-500", confirm: true\) once nothing is left for the run$/ },
  { name: "a pull request that conflicts", entries: [CONFLICTING], health: quiet, kind: "pull-conflict", reason: /^a11ign\/agent-org #1933 conflicts with main$/, act: /^respond\(key: "A11-501"\)$/ },
  { name: "a pull request that is red", entries: [RED], health: quiet, kind: "pull-red", reason: /#1950 is red: suite \(3\)/, act: /^respond\(key: "A11-502"\)$/ },
  { name: "a board that starts nothing it could for 20 minutes", entries: [QUEUED], health: healthOf({ startable: 1, freeSlots: 1, sinceLastStartMs: 45 * MINUTE }), kind: "not-starting",
    reason: /^1 queued run could start and 1 slot is free, but no run has started for 45 min$/, act: /^no board action: the watchdog restarts/ },
  { name: "a paused board with queued runs", entries: [QUEUED], health: healthOf({ sinceLastStartMs: 45 * MINUTE }), paused: true, kind: "not-starting", reason: /paused with 1 queued run$/, act: /^unpause\(\)$/ },
], ({ entries, health, kind, reason, act, paused }) => {
  const items = attentionItems({ asks: [], queue: queueOf(entries, { paused: paused === true }), health }, NOW);
  assert.equal(items.length, 1, JSON.stringify(items));
  assert.equal(items[0].kind, kind);
  assert.match(items[0].reason, reason);
  assert.match(items[0].act, act);
});

testEach("a board that is starting runs, or could not, is not listed as not starting", [
  { name: "a start 10 minutes ago", runs: { startable: 1, freeSlots: 1, sinceLastStartMs: 10 * MINUTE } },
  { name: "nothing startable", runs: { startable: 0, freeSlots: 1, sinceLastStartMs: 45 * MINUTE } },
  { name: "no free slot", runs: { startable: 1, freeSlots: 0, sinceLastStartMs: 45 * MINUTE } },
], ({ runs }) => {
  assert.deepEqual(attentionItems({ asks: [], queue: queueOf([QUEUED]), health: healthOf(runs) }, NOW), []);
});

const ONE_STARTABLE = { startable: 1, freeSlots: 1 } as const;

testEach("HEY-251: the not-starting item counts the stall as the watchdog does, not the time since the last start", [
  { name: "a last start 25 min ago and a run startable for 30 s", runs: { sinceLastStartMs: 25 * MINUTE, startableForMs: 30_000 }, minutes: null },
  { name: "a run startable for 25 min, last start 45 min ago", runs: { sinceLastStartMs: 45 * MINUTE, startableForMs: 25 * MINUTE }, minutes: 25 },
  { name: "a run startable for exactly 20 min", runs: { sinceLastStartMs: 45 * MINUTE, startableForMs: 20 * MINUTE }, minutes: null },
  { name: "a run startable for 45 min, with a start 10 min ago", runs: { sinceLastStartMs: 10 * MINUTE, startableForMs: 45 * MINUTE }, minutes: null },
  { name: "no run ever started, startable for 25 min", runs: { sinceLastStartMs: null, startableForMs: 25 * MINUTE }, minutes: 25 },
  { name: "no run ever started on an instance up 5 min", runs: { sinceLastStartMs: null }, uptimeMs: 5 * MINUTE, minutes: null },
], ({ runs, uptimeMs, minutes }) => {
  const { figures, watchdog } = healthOf({ ...ONE_STARTABLE, ...runs });
  assert.ok(figures);
  const health = { watchdog, figures: { ...figures, uptimeMs: uptimeMs ?? figures.uptimeMs } };
  const reasons = attentionItems({ asks: [], queue: queueOf([QUEUED]), health }, NOW).map(({ kind, reason }) => [kind, reason]);
  assert.deepEqual(reasons, minutes === null ? [] : [["not-starting", `1 queued run could start and 1 slot is free, but no run has started for ${minutes} min`]]);
});

const RESTARTED_AGO = 4 * MINUTE;

testEach("HEY-251: watchdog restarts that start nothing do not hide the stall, though each resets its count", [
  { name: "no-start restarts over 25 min with no start", sinceLastStartMs: 25 * MINUTE, words: "no run has started for 25 min" },
  { name: "no run ever started", sinceLastStartMs: null, words: "no run has started, although the watchdog restarted the board" },
  { name: "no run on record, and a restart days old", sinceLastStartMs: null, restartedAgo: 72 * HOUR, words: null },
  { name: "a start after the restart", sinceLastStartMs: 3 * MINUTE, words: null },
  { name: "a restart older than the last start", sinceLastStartMs: 25 * MINUTE, restartedAgo: 30 * MINUTE, words: null },
  { name: "a last start exactly 20 min ago", sinceLastStartMs: 20 * MINUTE, words: null },
  { name: "a restart for another reason", sinceLastStartMs: 25 * MINUTE, reason: "no-fill", words: null },
  { name: "nothing startable", sinceLastStartMs: 25 * MINUTE, startable: 0, words: null },
  { name: "no free slot", sinceLastStartMs: 25 * MINUTE, freeSlots: 0, words: null },
  { name: "a restart 9 h old and a run startable for 30 s", sinceLastStartMs: 10 * HOUR, restartedAgo: 9 * HOUR, startableForMs: 30_000, words: null },
  { name: "a restart exactly 20 min old", sinceLastStartMs: 10 * HOUR, restartedAgo: 20 * MINUTE, startableForMs: 30_000, words: null },
  { name: "a restart 19 min old still counts (accepted limit)", sinceLastStartMs: 10 * HOUR, restartedAgo: 19 * MINUTE, startableForMs: 30_000, words: "no run has started for 600 min" },
  { name: "a restart too old to count hands over to the ordinary count", sinceLastStartMs: 45 * MINUTE, restartedAgo: 21 * MINUTE, startableForMs: 21 * MINUTE, uptimeMs: 21 * MINUTE, words: "no run has started for 21 min" },
], ({ sinceLastStartMs, restartedAgo = RESTARTED_AGO, reason = "no-start", startable = 1, freeSlots = 1, startableForMs = RESTARTED_AGO, uptimeMs = RESTARTED_AGO, words }) => {
  const { figures } = healthOf({ startable, freeSlots, sinceLastStartMs, startableForMs });
  assert.ok(figures);
  const watchdog = { restartsLastHour: 2, restartsLastDay: 2, restartsTotal: 2, last: { at: NOW - restartedAgo, reason: reason as WatchdogReason, detail: "d" } };
  const health = { watchdog, figures: { ...figures, uptimeMs } };
  const reasons = attentionItems({ asks: [], queue: queueOf([QUEUED]), health }, NOW).map((item) => item.reason);
  assert.deepEqual(reasons, words === null ? [] : [`1 queued run could start and 1 slot is free, but ${words}`]);
});

test("with the health route unread, the not-starting check is skipped and the rest still listed", () => {
  const items = attentionItems({ asks: [A11_256_ASK], queue: queueOf([QUEUED]), health: null }, NOW);
  assert.deepEqual(items.map(({ kind }) => kind), ["session-ask"]);
});

/** The one item `entry` alone is listed as, asserted to be a Needs-you item. */
function needsYouItemOf(entry: ViewEntry) {
  const [item] = attentionItems({ asks: [], queue: queueOf([entry]), health: quiet }, NOW);
  assert.equal(item.kind, "needs-you");
  return item;
}

const STEP_ONE_PR = "https://github.com/a11ign/a11ign/pull/5776";
const PARTIAL = "step 1 of 2. What remains is step 2: the SECURITY.md change";
/** A11-589 as the board stalled it: step 1 merged as a partial, and the record already held a step 1 of other pull requests. */
const STALLED_589: ViewEntry = { ticket: { key: "A11-589", url: "u", branch: "b" }, phase: "finished", trackerState: "started", finishedAt: NOW - HOUR, outcome: { kind: "reviewed", prs: [{ url: STEP_ONE_PR }] },
  partial: PARTIAL, declared: { kind: "partial", remains: PARTIAL, urls: [STEP_ONE_PR] }, pullStates: { [STEP_ONE_PR]: "merged" }, steps: [{ step: 1, of: 2, prs: ["https://github.com/a11ign/a11ign/pull/5700"] }] };

test("HEY-106: a finished run stalled with a plan step left names that step and the one action that starts it: queue, not retry", () => {
  const item = needsYouItemOf(STALLED_589);
  assert.equal(item.reason, `Off the escalation list: Partial merged: ${PARTIAL}. Step 1 is not after step 1: nothing was queued. What remains is step 2 of 2: queue(keys: ["A11-589"]) starts it`);
  assert.equal(item.act, "queue(keys: [\"A11-589\"])");
});

test("HEY-106: a parked finished run stalled with a step left is not told to queue, which starts none while its workspace is held", () => {
  const item = needsYouItemOf({ ...STALLED_589, workspace: "w9", pane: "w9-1" });
  assert.doesNotMatch(item.reason, /What remains is step \d+ of \d+: queue/);
  assert.doesNotMatch(item.act, /queue\(/);
});

test("HEY-106: a finished run stalled with no step left, or with no stall, keeps the act it had", () => {
  const last = needsYouItemOf({ ...STALLED_589, partial: "step 2 of 2: the docs" });
  assert.doesNotMatch(last.reason, /What remains is step \d+ of \d+: queue/);
  assert.match(last.act, /^record the person's decision/);
  const plain = needsYouItemOf(NEEDS_YOU);
  assert.match(plain.act, /^record the person's decision/);
});

test("A11-479: a running run that reads Needs you on a dialog names its pane, and points at pane for the text", () => {
  const item = needsYouItemOf({ ticket: { key: "A11-468", url: "u", branch: "b" }, phase: "running", startedAt: NOW - HOUR, workspace: "w8", pane: "w8-1", waiting: true,
    prompt: "Claude Code is asking to trust /home/agent/.local/state/atomaut/tickets/A11-468: answer it in the terminal" });
  assert.match(item.reason, /Claude Code is asking to trust \/home\/agent\/.local\/state\/atomaut\/tickets\/A11-468/);
  assert.match(item.reason, /; pane w8-1 in workspace w8$/);
  assert.equal(item.act, "pane(key: \"A11-468\") shows it; answer the dialog with pane_input(key: \"A11-468\", choice: \"<its words>\", confirm: true) or in the run's terminal");
});

test("A11-479: a finished Needs-you run names no pane, and its act is unchanged", () => {
  const item = needsYouItemOf({ ...NEEDS_YOU, workspace: "w9", pane: "w9-1" });
  assert.doesNotMatch(item.reason, /pane/);
  assert.match(item.act, /^record the person's decision/);
});

test("A11-479: a Needs-you run that holds no workspace is not pointed at pane, which would answer that it has no terminal", () => {
  const item = needsYouItemOf({ ticket: { key: "A11-469", url: "u", branch: "b" }, phase: "starting", startedAt: NOW - HOUR, waiting: true, prompt: "a dialog" });
  assert.doesNotMatch(item.reason, /pane/);
  assert.equal(item.act, "answer the dialog in the run's terminal");
});

const ARMED_URL = "https://github.com/a11ign/agent-org/pull/2140";
/**
 * A finished run whose one pull request is approved at its head and carries `head`'s readings.
 * @param head the pull request readings to carry, such as red or pending checks
 * @param over the run fields to change from that default, such as its outcome or workspace
 */
const outOfQueueRun = (head: Partial<PullHead>, over: Partial<ViewEntry> = {}): ViewEntry => ({ ticket: { key: "A11-510", url: "u", branch: "b" }, phase: "finished", trackerState: "started", finishedAt: NOW - 2 * HOUR,
  outcome: { kind: "ready-pr", prs: [{ url: ARMED_URL }] }, pullStates: { [ARMED_URL]: "open" }, pullHeads: { [ARMED_URL]: { head: "c0ffee1234567890", approved: true, review: "approved", red: [], pending: [], ...head } }, ...over });
const notMergingOf = (entry: ViewEntry) => attentionItems({ asks: [], queue: queueOf([entry]), health: quiet }, NOW).filter(({ kind }) => kind === "not-merging");

test("A11-481: an approved pull request armed and BLOCKED on a check that has not passed is listed past 20 minutes, with respond; at exactly 20 it is not", () => {
  const [item, ...rest] = notMergingOf(outOfQueueRun({ pending: ["gate"], armedBlockedSince: NOW - (STUCK_MINUTES + 1) * MINUTE }));
  assert.deepEqual(rest, []);
  assert.deepEqual(item, { kind: "not-merging", key: "A11-510", reason: "a11ign/agent-org #2140 at c0ffee12 is approved and armed, and GitHub reads it BLOCKED: checks not passed: gate",
    since: NOW - (STUCK_MINUTES + 1) * MINUTE, act: "respond(key: \"A11-510\") to start a round on it", lane: "watching" });
  assert.deepEqual(notMergingOf(outOfQueueRun({ pending: ["gate"], armedBlockedSince: NOW - STUCK_MINUTES * MINUTE })), [], "exactly 20 minutes is not more");
});

testEach("A11-481: an approved pull request auto-merge is not on for is listed past 20 minutes, green or with a check still running; at exactly 20 it is not", [
  { name: "green", pending: [] },
  { name: "a check still running", pending: ["suite (1)"] },
], ({ pending }) => {
  const [item] = notMergingOf(outOfQueueRun({ pending, unarmedSince: NOW - (STUCK_MINUTES + 1) * MINUTE }));
  assert.equal(item.reason, "a11ign/agent-org #2140 at c0ffee12 is approved and auto-merge is not on for it");
  assert.equal(item.act, "respond(key: \"A11-510\") to start a round on it");
  assert.deepEqual(notMergingOf(outOfQueueRun({ pending, unarmedSince: NOW - STUCK_MINUTES * MINUTE })), []);
});

test("A11-481: a crashed run that holds no queued ticket is listed in its own words, and retry names it", () => {
  const [item] = attentionItems({ asks: [], queue: queueOf([A11_231]), health: quiet }, NOW);
  assert.deepEqual(item, { kind: "crashed", key: "A11-231", reason: "A11-231 crashed: fetch failed: ECONNRESET", since: NOW - 48 * HOUR, act: "retry(key: \"A11-231\")", lane: "watching" });
});

test("A11-481: #2017, also stamped armed and BLOCKED, is listed once, in the cancelled gate's words", () => {
  const stamped: ViewEntry = { ...PR_2017_RUN, pullHeads: { [PR_2017]: { ...present(PR_2017_RUN.pullHeads, "the pull request heads of the PR 2017 run")[PR_2017], armedBlockedSince: NOW - 3 * HOUR } } };
  const items = attentionItems({ asks: [], queue: queueOf([stamped]), health: quiet }, NOW);
  assert.deepEqual(items.map(({ kind, reason }) => ({ kind, reason })), [{ kind: "not-merging", reason: GATE_NOTE }]);
});

test("A11-481: one run's pull request found the old way and another found armed and BLOCKED are one item, each named once, since the earliest stamp", () => {
  const blocked = { head: "c0ffee1234567890", approved: true, review: "approved", red: [], pending: ["gate"], armedBlockedSince: NOW - 5 * HOUR } as const;
  const both: ViewEntry = { ...PR_2017_RUN, outcome: { kind: "ready-pr", prs: [{ url: PR_2017 }, { url: ARMED_URL }] }, pullStates: { [PR_2017]: "open", [ARMED_URL]: "open" },
    pullHeads: { ...PR_2017_RUN.pullHeads, [ARMED_URL]: blocked } };
  const [item] = notMergingOf(both);
  assert.equal(item.reason, `${GATE_NOTE}; a11ign/agent-org #2140 at c0ffee12 is approved and armed, and GitHub reads it BLOCKED: checks not passed: gate`);
  assert.equal(item.since, NOW - 5 * HOUR);
});

testEach("A11-481: a stamped pull request is not listed as not merging when the run is a draft, parked, or red (which pull-red lists)", [
  { name: "a draft", entry: outOfQueueRun({ armedBlockedSince: NOW - HOUR }, { outcome: { kind: "draft-pr", prs: [{ url: ARMED_URL }] } }), red: false },
  { name: "parked", entry: outOfQueueRun({ armedBlockedSince: NOW - HOUR }, { workspace: "w3" }), red: false },
  { name: "red, with no stamp, as the watch records it", entry: outOfQueueRun({ red: ["suite (2)"] }), red: true },
], ({ entry, red }) => {
  const items = attentionItems({ asks: [], queue: queueOf([entry]), health: quiet }, NOW);
  assert.deepEqual(items.filter(({ kind }) => kind === "not-merging"), []);
  assert.equal(items.some(({ kind }) => kind === "pull-red"), red);
});

test("A11-511: a running run on a trust dialog for a folder the board made is listed once, as a trust defect, and not as Needs you", () => {
  const directory = "/home/agent/.local/state/atomaut/tickets/A11-510";
  const entry: ViewEntry = { ticket: { key: "A11-510", url: "u", branch: "b" }, phase: "running", startedAt: NOW - HOUR, workspace: "w8", pane: "w8-1", waiting: true, prompt: defectSentence(directory) };
  const items = attentionItems({ asks: [], queue: queueOf([entry]), health: quiet }, NOW);
  assert.deepEqual(items.map(({ kind, key }) => `${kind} ${key}`), ["trust-defect A11-510"]);
  assert.match(items[0].reason, /a defect of the board's pre-trust \(A11-511\)/);
  assert.ok(items[0].reason.includes(directory), items[0].reason);
  assert.match(items[0].reason, /; pane w8-1 in workspace w8$/);
  assert.equal(items[0].act, "pane(key: \"A11-510\") shows it; a person answers the dialog with pane_input(key: \"A11-510\", choice: \"<its words>\", confirm: true) or in the run's terminal, and the board's pre-trust (claude-trust.ts) is at fault");
});

test("A11-511: a trust defect is listed after a session ask and before Needs you; a plain trust dialog for another directory is still Needs you", () => {
  const defect: ViewEntry = { ticket: { key: "A11-510", url: "u", branch: "b" }, phase: "running", startedAt: NOW - HOUR, workspace: "w8", pane: "w8-1", waiting: true, prompt: defectSentence(null) };
  const plain: ViewEntry = { ticket: { key: "A11-468", url: "u", branch: "b" }, phase: "running", startedAt: NOW - HOUR, workspace: "w9", pane: "w9-1", waiting: true, prompt: trustSentence("/home/agent/other") };
  const items = attentionItems({ asks: [A11_256_ASK], queue: queueOf([plain, defect, A11_256]), health: quiet }, NOW);
  assert.deepEqual(items.map(({ kind, key }) => `${kind} ${key}`), ["session-ask A11-256", "trust-defect A11-510", "needs-you A11-468"]);
});

const FREE_PULL = "https://github.com/a11ign/a11ign/pull/5755";
const stalledSignal = (target: string, key: string | null = null): BoardSignal => ({ kind: "stalled", key, target, reason: `${target} has had no new event for 5 h 0 min (stall timeout 3 h): last pull request updated at 13:00Z`, since: NOW - 5 * HOUR, act: "a" });

test("A11-552: a stalled item and a ticketless-pull item for the same pull request are listed once, as the ticketless-pull", () => {
  const ticketless: BoardSignal = { kind: "ticketless-pull", key: null, target: FREE_PULL, reason: "a11ign/a11ign #5755 (no ticket holds it): changes requested", since: NOW - HOUR, act: "a" };
  const items = attentionItems({ asks: [], queue: queueOf([]), health: quiet, signals: [stalledSignal(FREE_PULL), ticketless] }, NOW);
  assert.deepEqual(items.map(({ kind, target }) => [kind, target]), [["ticketless-pull", FREE_PULL]]);
});

test("A11-552: a stalled pull request that a signal without a target names in its words, or an item worked out here names, is listed once, as that item", () => {
  const approval: BoardSignal = { kind: "approval-not-covering-head", key: null, reason: "a11ign/a11ign #5755 is approved at abc1234, its head is def5678", since: NOW - HOUR, act: "a" };
  const bySignal = attentionItems({ asks: [], queue: queueOf([]), health: quiet, signals: [stalledSignal(FREE_PULL), approval] }, NOW);
  assert.deepEqual(bySignal.map(({ kind }) => kind), ["approval-not-covering-head"]);
  const worked = attentionItems({ asks: [], queue: queueOf([PR_2017_RUN]), health: quiet }, NOW);
  assert.equal(worked.length, 1, "#2017 is listed as not merging");
  const again = attentionItems({ asks: [], queue: queueOf([PR_2017_RUN]), health: quiet, signals: [stalledSignal(PR_2017, "A11-390")] }, NOW);
  assert.deepEqual(again.map(({ kind }) => kind), ["not-merging"]);
});

test("A11-552: a stalled run is dropped when another item is about the same ticket, and kept when no item is", () => {
  const crashed = attentionItems({ asks: [], queue: queueOf([A11_231]), health: quiet, signals: [stalledSignal("A11-231", "A11-231"), stalledSignal("A11-77", "A11-77")] }, NOW);
  assert.deepEqual(crashed.map(({ kind, key }) => [kind, key]), [["crashed", "A11-231"], ["stalled", "A11-77"]]);
  assert.deepEqual(attentionItems({ asks: [A11_256_ASK], queue: queueOf([A11_256]), health: quiet, signals: [stalledSignal("A11-256", "A11-256")] }, NOW).map(({ kind }) => kind), ["session-ask"]);
});

test("A11-552: a stall ranks below every specific detector of the same weight: after ticketless-pull and before a conflict or a red pull request", () => {
  const ticketless: BoardSignal = { kind: "ticketless-pull", key: null, target: "https://github.com/a11ign/a11ign/pull/1", reason: "a11ign/a11ign #1 (no ticket holds it): red", since: NOW, act: "a" };
  const red: ViewEntry = { ...PR_2017_RUN, pullHeads: { [PR_2017]: { ...present(PR_2017_RUN.pullHeads, "the pull request heads of the PR 2017 run")[PR_2017], red: ["suite"] } } };
  const kinds = attentionItems({ asks: [], queue: queueOf([red]), health: quiet, signals: [stalledSignal(FREE_PULL), ticketless] }, NOW).map(({ kind }) => kind);
  assert.deepEqual(kinds.filter((kind) => ["ticketless-pull", "stalled", "pull-red"].includes(kind)), ["ticketless-pull", "stalled", "pull-red"]);
});

test("A11-554: a filing-held item is listed, with its target, in findings waiting: after a stalled one, which is watching (HEY-265)", () => {
  const held: BoardSignal = { kind: "filing-held", key: null, target: "stalled:A11-77", reason: "held by the daily cap of 10 agent-filed tickets: would file stalled: A11-77", since: NOW - HOUR, act: "no board action" };
  const items = attentionItems({ asks: [], queue: queueOf([]), health: quiet, signals: [held, stalledSignal(FREE_PULL)] }, NOW);
  assert.deepEqual(items.map(({ kind }) => kind), ["stalled", "filing-held"]);
  assert.equal(items[1].target, "stalled:A11-77");
});

test("A11-559: an idle-fill-cap item is listed after a stalled one, in watching, and a filing-held one is in the lane after them (HEY-265)", () => {
  const cap: BoardSignal = { kind: "idle-fill-cap", key: null, reason: "Idle fill reached its cap of 10 runs today (UTC); 1 ready ticket waits: A11-11", since: NOW - HOUR, act: "queue(keys: [A11-11]) to queue them yourself, or raise tickets.idleFill.perDay" };
  const held: BoardSignal = { kind: "filing-held", key: null, target: "stalled:A11-77", reason: "held by the daily cap", since: NOW - HOUR, act: "no board action" };
  const items = attentionItems({ asks: [], queue: queueOf([]), health: quiet, signals: [held, cap, stalledSignal(FREE_PULL)] }, NOW);
  assert.deepEqual(items.map(({ kind }) => kind), ["stalled", "idle-fill-cap", "filing-held"]);
});

/** HEY-2 as it sat on 2026-12-13: running, its agent idle at an empty prompt since `minutes` ago, with `over` it. */
const idleRun = (minutes: number, over: Partial<ViewEntry> = {}): ViewEntry => ({ ticket: { key: "HEY-2", url: "u", branch: "b" }, phase: "running", startedAt: NOW - HOUR,
  workspace: "w1", pane: "w1:p1", idleSince: NOW - minutes * MINUTE, ...over });
const idleOf = (entry: ViewEntry) => attentionItems({ asks: [], queue: queueOf([entry]), health: quiet }, NOW).filter(({ kind }) => kind === "idle-at-prompt");

test("HEY-5: a running run idle at its prompt for 11 minutes is listed, with how to read its pane and type into it", () => {
  const since = NOW - 11 * MINUTE;
  assert.deepEqual(idleOf(idleRun(11)), [{ kind: "idle-at-prompt", key: "HEY-2", since, reason: "HEY-2 has sat idle at its prompt since 17:49Z; pane w1:p1 in workspace w1",
    act: "pane(key: \"HEY-2\") shows it; pane_input(key: \"HEY-2\", text: \"continue\", confirm: true) sends it on", lane: "watching" }]);
});

testEach("HEY-5: an idle clock is not listed when the run is not idle for a person to act on", [
  { name: "idle 9 minutes", entry: idleRun(9) },
  { name: "idle exactly the limit", entry: idleRun(10) },
  { name: "no idle clock", entry: idleRun(11, { idleSince: undefined }) },
  { name: "a finished run", entry: idleRun(11, { phase: "finished", outcome: { kind: "stopped" } }) },
  { name: "on a dialog, which needs-you lists", entry: idleRun(11, { waiting: true }) },
  { name: "waiting on its own background work", entry: idleRun(11, { idleBackground: true }) },
  { name: "out of Claude allowance", entry: idleRun(11, { allowance: { until: NOW + HOUR, text: "limit", since: NOW - HOUR } }) },
  { name: "held at the host's Claude login (HEY-120)", entry: idleRun(11, { loginHeld: { since: NOW - HOUR } }) },
], ({ entry }) => {
  assert.deepEqual(idleOf(entry), []);
});

test("HEY-5: an idle item does not hide the same run's stalled item, which the operator run may act on", () => {
  const stalled = { at: NOW - HOUR, kind: "stalled" as const, key: "HEY-2", target: "HEY-2", reason: "no event for 4 hours", since: NOW - 5 * HOUR, act: "respond(key: \"HEY-2\")" };
  const items = attentionItems({ asks: [], queue: queueOf([idleRun(11)]), health: quiet, signals: [stalled] }, NOW);
  assert.deepEqual(items.map(({ kind }) => kind), ["idle-at-prompt", "stalled"]);
});

/** The `needs-you` reason `needs_attention` gives a running run waiting at a dialog, with the `working` note it left. */
const dialogReason = (working?: ViewEntry["working"]): string => {
  const entry: ViewEntry = { ticket: { key: "A11-468", url: "u", branch: "b" }, phase: "running", startedAt: NOW - HOUR, workspace: "w8", pane: "w8-1", waiting: true, prompt: "Which database?", working };
  return attentionItems({ asks: [], queue: queueOf([entry]), health: quiet }, NOW).find(({ kind }) => kind === "needs-you")?.reason ?? "";
};

test("HEY-136: a run at a dialog is off the list in needs_attention as on its card, with a working note too", () => {
  assert.match(dialogReason(), /^Off the escalation list: Which database\?/);
  assert.match(dialogReason({ reason: "step 2", at: NOW - HOUR }), /^Off the escalation list: step 2/);
});

/** The finished run of HEY-1 whose one pull request merged, declaring `partial`, after steps 1 and 2 of its plan. */
const mergedPartialRun = (partial: string): ViewEntry => ({
  ticket: { key: "HEY-1" }, phase: "finished", finishedAt: NOW - HOUR, trackerState: "started", partial, declared: { kind: "partial", remains: partial, urls: [PASS_PULL] },
  outcome: { kind: "ready-pr", prs: [{ repo: "a", url: PASS_PULL }] }, pullStates: { [PASS_PULL]: "merged" }, steps: [{ step: 1, of: 3, prs: [] }, { step: 2, of: 3, prs: [] }],
}) as unknown as ViewEntry;
const PASS_PULL = "https://github.com/a11ign/a/pull/8";
const itemsFor = (partial: string) => attentionItems({ asks: [], queue: queueOf([mergedPartialRun(partial)]), health: quiet }, NOW).map(({ kind }) => kind);

test("HEY-140: a merged pass of a repeating step raises no card, where a merged step that moves the plan nowhere raises one", () => {
  for (const pass of [1, 2]) assert.deepEqual(itemsFor(`pass ${pass} of step 3 (repeats)`), [], `pass ${pass}`);
  assert.deepEqual(itemsFor("step 2 of 3"), ["needs-you"], "the control");
});

/** The host of 2026-12-17: 51 filings held, 44 by the daily cap and 7 for an escalation item's area, two long waits and a workflow that does not start. */
function heldHost() {
  const signal = (entry: HeldEntry): BoardSignal => ({ kind: "filing-held", key: null, target: entry.id, since: null, act: "no board action",
    reason: entry.why === "escalation" ? `${entry.runKey}'s worker found "${entry.title}" in the escalation list's ${entry.escalation} area: a person decides`
      : `held by the daily cap of 10 agent-filed tickets: would file ${entry.title} (found by ${entry.runKey}'s worker)` });
  const workflow: BoardSignal = { kind: "workflow-not-starting", key: null, reason: "a11ign/lab dependabot-auto: the last 3 runs ended startup_failure", since: NOW - 5 * HOUR, act: "fix the workflow" };
  const wait = (key: string): ViewEntry => ({ ticket: { key }, phase: "running", working: { reason: "a matrix", at: NOW, waiting: true, until: NOW + 6 * HOUR } }) as unknown as ViewEntry;
  const reads = { asks: [], queue: queueOf([wait("A11-613"), wait("A11-614")]), health: quiet, signals: [workflow, ...REAL_HELD.map(signal)] };
  const filings: FilingsView = { at: NOW, state: "held", groups: groupHeld(REAL_HELD).map((group): FilingGroupView => ({ ...group, state: "held" })) };
  return { reads, filings };
}
const laneCounts = (items: readonly Pick<LanedItem, "lane">[]) => Object.fromEntries(ATTENTION_LANES.map((lane) => [lane, items.filter((item) => item.lane === lane).length]));

test("HEY-160: of 51 held filings, 2 long waits and 1 workflow that does not start, only the 7 held for an escalation item are needs you", () => {
  const { reads } = heldHost();
  assert.deepEqual(laneCounts(attentionItems(reads, NOW)), { "needs-you": 7, "findings-waiting": 44, watching: 2, health: 1, gathered: 0 });
});

test("HEY-160: with the held filings read, the same defect found by four workers is one item, so 48 are listed, and the 7 stay needs you", () => {
  const { reads, filings } = heldHost();
  const items = attentionItems({ ...reads, filings }, NOW);
  assert.deepEqual(laneCounts(items), { "needs-you": 7, "findings-waiting": 41, watching: 3, health: 1, gathered: 0 }, "the third watching item says that 41 groups wait");
  assert.equal(items.filter(({ kind }) => kind === "filing-held").length, 48);
});

test("HEY-160: the items come in lane order, needs you, watching, health, findings waiting (HEY-265), and by kind and age within a lane", () => {
  const { reads, filings } = heldHost();
  const lanes = attentionItems({ ...reads, filings }, NOW).map(({ lane }) => lane);
  assert.deepEqual([...new Set(lanes)], ["needs-you", "watching", "health", "findings-waiting"]);
  assert.deepEqual(lanes, lanes.toSorted((a, b) => ATTENTION_LANES.indexOf(a) - ATTENTION_LANES.indexOf(b)));
});

test("HEY-160: a person's item beats a held filing that is older: the claude-login item is needs you, and listed before findings waiting", () => {
  const login: BoardSignal = { kind: "claude-login", key: null, reason: "the host's Claude login expired", since: NOW - 1, act: "log in again" };
  const held: BoardSignal = { kind: "filing-held", key: null, target: "stalled:A11-77", reason: "held by the daily cap", since: NOW - 9 * HOUR, act: "no board action" };
  assert.deepEqual(attentionItems({ asks: [], queue: queueOf([]), health: quiet, signals: [held, login] }, NOW).map(({ kind }) => kind), ["claude-login", "filing-held"]);
});

test("HEY-499: a Needs-you run with no call that starts it is told only of Dismiss, or of nothing while a pull request is open", () => {
  const url = "https://github.com/a11ign/agent-org/pull/1960";
  const concluded: ViewEntry = { ...NEEDS_YOU, handedBack: "asks", outcome: { kind: "done" } };
  assert.equal(needsYouItemOf(concluded).act, "dismiss(key: \"A11-500\", confirm: true) once nothing is left for the run");
  assert.equal(needsYouItemOf({ ...concluded, pullStates: { [url]: "open" }, opened: [{ repo: "agent-org", url }] }).act, "no board action: a person decides on its pull request");
});
