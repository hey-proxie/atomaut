// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the board's list view, in memory; nothing is read or spawned
/** HEY-114: `needs_attention` lists a running run whose declared wait ends more than 60 minutes ahead as `long-wait`, and no other. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ATTENTION_KINDS, attentionItems } from "../needs-attention.ts";
import { HOUR, MINUTE, NOW } from "../board/board-cases.test.support.ts";
import { LONG_WAIT_MINUTES } from "./long-wait.ts";
import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";

const KEY = "A11-613";
const runWith = (working: Record<string, unknown> | undefined, over: Record<string, unknown> = {}) => ({ ticket: { key: KEY }, phase: "running", working, ...over }) as unknown as ViewEntry;
const waiting = (until: number | undefined, over: Record<string, unknown> = {}) => runWith({ reason: "the 20-run matrix runs one at a time", at: NOW, waiting: true, ...(until === undefined ? {} : { until }), ...over });
const itemsFor = (entries: readonly ViewEntry[]) => attentionItems({ asks: [], queue: { entries, max: 10 }, health: null }, NOW);

test("HEY-114: a working outcome that declared until = now + 6 h is one long-wait item with its key, reason and until", () => {
  const until = NOW + 6 * HOUR;
  assert.deepEqual(itemsFor([waiting(until)]), [{
    kind: "long-wait", key: KEY, since: NOW,
    reason: `declared a wait until ${new Date(until).toISOString()}, 360 min from now: the 20-run matrix runs one at a time`,
    act: `pane(key: "${KEY}") shows the run; if the result is already clear or the wait can run in parallel or in CI, record that with add_decision(key: "${KEY}", …) and stop(key: "${KEY}"), else leave it to run`,
    lane: "watching",
  }]);
});

test("HEY-114: a wait of 60 minutes or less is not listed, and one minute past 60 is", () => {
  assert.deepEqual(itemsFor([waiting(NOW + 59 * MINUTE)]), []);
  assert.deepEqual(itemsFor([waiting(NOW + LONG_WAIT_MINUTES * MINUTE)]), [], "exactly 60 minutes is not more than 60");
  assert.equal(itemsFor([waiting(NOW + (LONG_WAIT_MINUTES + 1) * MINUTE)]).length, 1);
});

test("HEY-114: a working outcome with no declared until is not listed: the board's 3 hours is its own default", () => {
  assert.deepEqual(itemsFor([waiting(undefined)]), []);
  assert.deepEqual(itemsFor([runWith({ reason: "r", at: NOW - 4 * HOUR })]), [], "4 hours past the default deadline is a stall's, not a declaration");
});

test("HEY-114: a run whose agent is working again is not listed, although its note keeps the until", () => {
  assert.deepEqual(itemsFor([waiting(NOW + 6 * HOUR, { waiting: false })]), []);
  assert.deepEqual(itemsFor([runWith({ reason: "r", at: NOW, until: NOW + 6 * HOUR })]), []);
});

test("HEY-114: a run waiting on the person's session is listed as a session ask only, and a finished run is not listed", () => {
  const session = waiting(NOW + 6 * HOUR, { waits: [{ kind: "session" }] });
  assert.deepEqual(itemsFor([session]), [], "the entry itself adds no long-wait");
  const ask = { kind: "waiting-run", key: KEY, url: "u", pullRequests: [], ask: "run it", sentAt: NOW - HOUR, answer: "/a" } as const;
  assert.deepEqual(attentionItems({ asks: [ask], queue: { entries: [session], max: 10 }, health: null }, NOW).map(({ kind }) => kind), ["session-ask"]);
  assert.deepEqual(itemsFor([runWith({ reason: "r", at: NOW, until: NOW + 6 * HOUR }, { phase: "finished" })]), []);
});

test("HEY-114: the long-wait item ranks after a stalled item and before the daily cap's", () => {
  assert.ok(ATTENTION_KINDS.indexOf("stalled") < ATTENTION_KINDS.indexOf("long-wait") && ATTENTION_KINDS.indexOf("long-wait") < ATTENTION_KINDS.indexOf("idle-fill-cap"));
});
