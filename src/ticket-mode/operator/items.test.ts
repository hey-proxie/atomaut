/**
 * A11-555: the actions the board allows for each kind of needs-attention item, and the sort into offered, waiting and routed.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import type { OperatorItem, RunRecord, Taken } from "./index.types.ts";
import { allowedFor, sortItems } from "./items.ts";
import type { Sorting } from "./items.types.ts";
import { EMPTY_LEDGER } from "./ledger.ts";

const item = (kind: OperatorItem["kind"], over: Partial<OperatorItem> = {}): OperatorItem => ({ kind, key: "A11-1", reason: "why", since: null, act: "no board action: a person decides", ...over });
const PLAIN = { botPull: false, redPulls: 0 };

testEach("the plan's table: the actions the board allows for each kind", [
  { name: "crashed", item: item("crashed", { act: 'retry(key: "A11-1")' }), context: PLAIN, allowed: ["retry", "link", "comment"] },
  { name: "pull-red with a red pull to name", item: item("pull-red", { act: 'respond(key: "A11-1")' }), context: { botPull: false, redPulls: 1 }, allowed: ["respond", "rerun", "link", "comment"] },
  { name: "pull-red with none the board can name", item: item("pull-red"), context: PLAIN, allowed: ["respond", "link", "comment"] },
  { name: "pull-conflict", item: item("pull-conflict"), context: PLAIN, allowed: ["respond", "link", "comment"] },
  { name: "not-merging whose act names respond", item: item("not-merging", { act: 'respond(key: "A11-1") to start a round on it' }), context: PLAIN, allowed: ["respond", "link", "comment"] },
  { name: "not-merging whose act reads no board action", item: item("not-merging", { act: "no board action: a person merges it" }), context: PLAIN, allowed: [] },
  { name: "a stalled queued run, whose act names no verb of the operator", item: item("stalled", { act: 'board_status(detail: true) names what holds it, and the board starts it once it is free; or remove(key: "A11-1", confirm: true) takes it off the queue' }), context: PLAIN, allowed: [] },
  { name: "a stalled running run, whose act names no verb of the operator", item: item("stalled", { act: 'pane(key: "A11-1") shows where it sits; with no dialog there, pane_input(key: "A11-1", text: "continue", confirm: true) sends it on, or stop(key: "A11-1", confirm: true) ends it' }), context: PLAIN, allowed: [] },
  { name: "a stalled pull request whose act names respond", item: item("stalled", { act: 'respond(key: "A11-1") to start a round on it' }), context: PLAIN, allowed: ["respond", "link", "comment"] },
  { name: "unread-pull, retry", item: item("unread-pull", { act: 'no board action: check the address, then retry(key: "A11-1")' }), context: PLAIN, allowed: ["retry", "link", "comment"] },
  { name: "not-starting, the board itself", item: item("not-starting", { key: null, act: "no board action: the watchdog restarts a board that starts nothing" }), context: PLAIN, allowed: [] },
  { name: "queue-stalled, answer a session ask", item: item("queue-stalled", { act: 'answer_session_ask(key: "A11-1", result: "x") or stop the run' }), context: PLAIN, allowed: [] },
  { name: "a dependency bot's stalled pull request with no ticket", item: item("stalled", { key: null, target: "https://github.com/a11ign/lab/pull/7", act: "a person comments" }), context: { botPull: true, redPulls: 0 }, allowed: ["rerun", "rebase"] },
  { name: "a dependency bot's ticketless pull request", item: item("ticketless-pull", { key: null, target: "https://github.com/a11ign/lab/pull/7" }), context: { botPull: true, redPulls: 0 }, allowed: ["rerun", "rebase"] },
  { name: "a ticketless pull request no bot opened is the filer's", item: item("ticketless-pull", { key: null, target: "https://github.com/a11ign/lab/pull/7" }), context: PLAIN, allowed: [] },
  { name: "workflow-not-starting is the filer's, after 6 hours", item: item("workflow-not-starting", { key: null }), context: PLAIN, allowed: [] },
  { name: "filed-unqueued", item: item("filed-unqueued"), context: PLAIN, allowed: ["queue", "link", "comment"] },
], ({ item: each, context, allowed }) => {
  assert.deepEqual(allowedFor(each, context), allowed);
});

const NOW = Date.UTC(2026, 11, 6, 12);
const HOUR = 60 * 60 * 1000;
const sorting = (over: Partial<Sorting> = {}): Sorting => ({ ledger: EMPTY_LEDGER, now: NOW, redPullsOf: () => [], isBotPull: async () => false, ...over });

test("the escalation kinds are routed to the chairman and never offered; the rest are offered in order with their numbers", async () => {
  const items = [item("session-ask"), item("trust-defect"), item("needs-you"), item("person-check"), item("tracker-full", { key: null }), item("filing-held", { key: null }), item("request-failed", { key: null }), item("crashed", { key: "A11-2", act: 'retry(key: "A11-2")' }), item("pull-conflict", { key: "A11-3" })];
  const { offered, routed } = await sortItems(items, sorting());
  assert.deepEqual(routed.map(({ kind, to }) => [kind, to]), [["session-ask", "chairman"], ["trust-defect", "chairman"], ["needs-you", "chairman"], ["person-check", "chairman"], ["tracker-full", "chairman"], ["filing-held", "chairman"], ["request-failed", "chairman"]]);
  assert.deepEqual(offered.map(({ n, item: each }) => [n, each.kind]), [[1, "crashed"], [2, "pull-conflict"]]);
});

test("HEY-263: a dead blocker's long-wait is the managing session's: the operator neither offers nor routes it to the chairman", async () => {
  assert.deepEqual(await sortItems([item("long-wait", { target: "dead-blocker:A11-1" })], sorting()), { offered: [], routed: [] });
});

test("HEY-114: a long-wait item is routed to the chairman: the operator has no action that shortens a wait", async () => {
  const { offered, routed } = await sortItems([item("long-wait")], sorting());
  assert.deepEqual(offered, []);
  assert.deepEqual(routed.map(({ kind, to }) => [kind, to]), [["long-wait", "chairman"]]);
});

/** An operator run that started `hoursAgo` hours before NOW, with `over` for its other fields. */
const runHoursAgo = (hoursAgo: number, over: object) => ({ at: NOW - hoursAgo * HOUR, model: "haiku", offered: [], routed: [], actions: [], refused: [], state: "ok" as const, costUsd: 0, ...over });
/** An operator run that started `hoursAgo` hours before NOW, with `actions` taken. */
const runOfActions = (hoursAgo: number, actions: Taken[]) => ({ at: NOW - hoursAgo * HOUR, model: "haiku", offered: [], routed: [], actions, refused: [], state: "ok" as const, costUsd: 0 });

test("a stalled pull request is offered rerun and rebase only when the bot read says a dependency bot opened it", async () => {
  const stalled = item("stalled", { key: null, target: "https://github.com/a11ign/lab/pull/7", act: "a person comments" });
  const bot = await sortItems([stalled], sorting({ isBotPull: async () => true }));
  assert.deepEqual(bot.offered.map(({ allowed, pulls }) => [allowed, pulls]), [[["rerun", "rebase"], ["https://github.com/a11ign/lab/pull/7"]]]);
  const human = await sortItems([stalled], sorting());
  assert.deepEqual(human.offered, []);
});

test("a red pull request is offered rerun for the red pull requests of its run", async () => {
  const { offered } = await sortItems([item("pull-red", { act: 'respond(key: "A11-1")' })], sorting({ redPullsOf: (key) => (key === "A11-1" ? ["https://github.com/a11ign/lab/pull/9"] : []) }));
  assert.deepEqual(offered.map(({ allowed, pulls }) => [allowed, pulls]), [[["respond", "rerun", "link", "comment"], ["https://github.com/a11ign/lab/pull/9"]]]);
});

test("an item acted on 3 hours ago is offered again, one acted on 1 hour ago waits, and a refusal by the board's tool counts as an attempt but an entry refused before it does not", async () => {
  const crashed = [item("crashed", { act: 'retry(key: "A11-1")' })];
  const tried = { refused: [{ kind: "crashed", key: "A11-1", do: "retry", why: "no", tried: true }] };
  const untried = { refused: [{ kind: "crashed", key: "A11-1", do: "retry", why: "over the cap", tried: false }] };
  const offeredAfter = async (runs: RunRecord[]) => {
    const sorted = await sortItems(crashed, sorting({ ledger: { runs } }));
    return sorted.offered.length;
  };
  assert.equal(await offeredAfter([runHoursAgo(1, tried)]), 0);
  assert.equal(await offeredAfter([runHoursAgo(1, untried)]), 1);
  assert.equal(await offeredAfter([runHoursAgo(3, tried)]), 1);
});

test("two actings in 24 hours route the item to the chairman, with the reason; two actions in ONE run are one acting", async () => {
  const retry = { kind: "crashed", key: "A11-1", do: "retry" };
  const comment = { kind: "crashed", key: "A11-1", do: "comment" };
  const crashed = [item("crashed", { act: 'retry(key: "A11-1")' })];
  const twice = await sortItems(crashed, sorting({ ledger: { runs: [runOfActions(10, [retry]), runOfActions(4, [retry])] } }));
  assert.deepEqual(twice.offered, []);
  assert.deepEqual(twice.routed.map(({ to, why }) => [to, why]), [["chairman", "the operator acted twice and it is still listed"]]);
  const once = await sortItems(crashed, sorting({ ledger: { runs: [runOfActions(4, [retry, comment])] } }));
  assert.equal(once.offered.length, 1);
  const old = await sortItems(crashed, sorting({ ledger: { runs: [runOfActions(30, [retry]), runOfActions(4, [retry])] } }));
  assert.equal(old.offered.length, 1, "an acting 30 hours ago is outside the 24");
});
