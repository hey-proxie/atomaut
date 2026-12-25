// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- queues built with the board's own transitions, a fake tracker and a state directory of the test's own
/** HEY-305: #2603's decisions round, queued at 23:27 on 2026-12-22, was dropped at 23:40 because the pull request had merged, and nothing said the decision was not met. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { attentionItems } from "../../mcp/needs-attention.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { syncBoardFiling } from "../board-filing/sweep.ts";
import { SOURCES, syncBoardSignals } from "../board-signals/sweep.ts";
import { loadSignals } from "../board-signals/store.ts";
import { finishedWith } from "../pull-reading/kept-pulls-fixture.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { decisionsRound } from "../queue/queue-decisions.ts";
import { find, replace, reviewRound, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { settleRoundPulls } from "../queue/queue-round-pulls.ts";
import { feedbackRound } from "../queue/queue-transitions.ts";
import { logEvent } from "../queue/run-log.ts";
import type { RoundCause } from "../queue/run-log.types.ts";
import { droppedRoundSignals } from "./detect.ts";

const KEY = "HEY-299";
const PULL = "https://github.com/hey-proxie/atomaut/pull/2603";
const DECISION = "Do not merge #2603 as it stands";
const at = (time: string): number => Date.parse(`2026-12-22T${time}Z`);
const QUEUED = at("23:27:00");
const DROPPED = at("23:40:04");

const roundFor = (cause: RoundCause): Queue => logEvent(waitingRound(), KEY, { at: QUEUED, body: { kind: "round", cause, reason: DECISION } });

/** HEY-299 finished on #2603 and queued again as a review round, with no `round` event yet. */
function waitingRound(): Queue {
  const prs = [{ repo: "atomaut", url: PULL }];
  const finished = finishedWith(KEY, { kind: "ready-pr", prs }, { at: QUEUED - 1000 });
  return replace(finished, KEY, (entry) => ({ ...reviewRound(entry, prs, QUEUED), feedback: "the gate is red" }));
}

const dropped = (queue: Queue, state: "merged" | "closed" = "merged"): Queue => settleRoundPulls(queue, KEY, { states: { [PULL]: state }, now: DROPPED });
const signalsOf = (queue: Queue, now = DROPPED) => droppedRoundSignals(queue.runLog ?? {}, now);

test("HEY-305: the decisions round dropped at 23:40 is one item that names the decision, the pull request and where the text is", () => {
  const [item, ...rest] = signalsOf(dropped(roundFor("decisions")));
  assert.deepEqual(rest, []);
  assert.deepEqual([item.kind, item.key, item.since, item.target], ["round-not-done", KEY, DROPPED, `${PULL} decisions 2026-12-22T23:40:04.000Z`]);
  assert.equal(item.reason, `${KEY}: the decisions round was dropped because hey-proxie/atomaut #2603 merged before it ran, so what was asked is not done: "${DECISION}". The whole text is in ${KEY}'s Decisions: ${PULL}`);
});

test("HEY-305: a feedback round and a person's Respond are items too", () => {
  for (const cause of ["feedback", "asked"] as const) {
    const [item] = signalsOf(dropped(roundFor(cause)));
    assert.match(item.reason, new RegExp(`the ${cause} round was dropped .*the pull request's reviews`));
  }
});

test("HEY-305: a checks round, a conflict round and a round dropped by a close give none", () => {
  assert.deepEqual(signalsOf(dropped(roundFor("checks"))), []);
  assert.deepEqual(signalsOf(dropped(roundFor("conflict"))), []);
  assert.deepEqual(signalsOf(dropped(roundFor("decisions"), "closed")), []);
});

test("HEY-305: a round `feedbackRound` queues for checks or a conflict alone gives none, and one for a review gives an item", () => {
  const finished = finishedWith(KEY, { kind: "ready-pr", prs: [{ repo: "atomaut", url: PULL }] }, { at: QUEUED - 1000 });
  const queuedBy = (options: Readonly<{ stateOnly: boolean }>): Queue => feedbackRound({ ...finished, entries: finished.entries.map((entry) => ({ ...entry, watched: true })) }, KEY, { feedback: "the gate is red", now: QUEUED, heads: undefined, options });
  assert.equal(signalsOf(dropped(queuedBy({ stateOnly: true }))).length, 0);
  assert.equal(signalsOf(dropped(queuedBy({ stateOnly: false }))).length, 1);
});

test("HEY-305: an older unanswered Respond is not reported when a later checks round is dropped", () => {
  const stopped = logEvent(roundFor("asked"), KEY, { at: QUEUED + 1, body: { kind: "finished", outcome: "needs-human" } });
  assert.deepEqual(signalsOf(dropped(logEvent(stopped, KEY, { at: QUEUED + 2, body: { kind: "round", cause: "checks", reason: "red" } }))), []);
});

test("HEY-305: a decision added to a round already queued for red checks is named, though no `round` event names it", () => {
  const [item] = signalsOf(dropped(decisionsRound(roundFor("checks"), KEY, { added: [DECISION], now: QUEUED + 1 })));
  assert.match(item.reason, new RegExp(`the decisions round was dropped .*"${DECISION}"`));
});

test("HEY-305: a decisions round that started, crashed and was queued again is still an item when its drop names no cause", () => {
  const started = logEvent(roundFor("decisions"), KEY, { at: QUEUED + 1, body: { kind: "started", model: "m", effort: "e", instance: null } });
  const crashed = logEvent(started, KEY, { at: QUEUED + 2, body: { kind: "finished", outcome: "crashed" } });
  assert.match(signalsOf(dropped(crashed))[0].reason, /the decisions round was dropped/);
  const answered = logEvent(started, KEY, { at: QUEUED + 2, body: { kind: "finished", outcome: "reviewed" } });
  assert.deepEqual(signalsOf(dropped(answered)), [], "a round that answered it left nothing undone");
});

test("HEY-305: a merge the log saw before the drop is still the round's, and a drop older than 7 days is not listed", () => {
  const seen = logEvent(roundFor("decisions"), KEY, { at: QUEUED + 1, body: { kind: "merged", url: PULL } });
  assert.equal(signalsOf(dropped(seen)).length, 1);
  assert.equal(signalsOf(dropped(seen), DROPPED + 7 * 24 * 60 * 60 * 1000).length, 0);
});

test("HEY-305: the board's sources list it under watching until the filing pass has filed its ticket", async () => {
  const stateDir = tmpDir("dropped-rounds-");
  const tracker = createFakeTracker([]);
  tracker.setFiling({ teams: ["HEY"], labels: { HEY: ["Ticket mode"] } });
  const queue = dropped(roundFor("decisions"));
  assert.ok(find(queue, KEY));
  const clock = { ms: DROPPED };
  const ctx = { source: tracker, store: { get: () => queue }, settings: { stateDir, filing: { afterHours: 6, dailyCap: 10 } }, now: () => clock.ms } as unknown as PoolContext;
  const source = SOURCES.filter(({ name }) => name === "dropped rounds");
  await syncBoardSignals(ctx, source);
  const [item] = attentionItems({ asks: [], queue: { entries: [] } as never, health: null, signals: loadSignals(stateDir) }, clock.ms);
  assert.deepEqual([item.kind, item.lane], ["round-not-done", "watching"]);
  await syncBoardFiling(ctx, () => {});
  clock.ms += 7 * 60 * 60 * 1000;
  await syncBoardFiling(ctx, () => {});
  const ticket = tracker.ticketOf("FAKE-1");
  assert.match(ticket?.description ?? "", new RegExp(`${DECISION}[\\s\\S]*Detector target: round-not-done ${PULL} decisions`));
  await syncBoardSignals(ctx, source);
  assert.deepEqual(loadSignals(stateDir), []);
});

test("HEY-325: a round the reviewer's approval settled is no item, though another pull request of it merged before", () => {
  const merged = logEvent(roundFor("decisions"), KEY, { at: QUEUED + 1, body: { kind: "merged", url: `${PULL}0` } });
  const approved = logEvent(merged, KEY, { at: DROPPED, body: { kind: "round-dropped", cause: "decisions", reason: DECISION, approved: [{ url: PULL, head: "h1" }] } });
  assert.deepEqual(signalsOf(approved), []);
});

test("HEY-325: a re-review logged after a decisions round was queued does not rename what the dropped round was to do", () => {
  const rereviewed = logEvent(roundFor("decisions"), KEY, { at: QUEUED + 1, body: { kind: "round", cause: "rereview", reason: "asked again" } });
  const [item] = signalsOf(dropped(rereviewed));
  assert.match(item.reason, /the decisions round was dropped because/);
});
