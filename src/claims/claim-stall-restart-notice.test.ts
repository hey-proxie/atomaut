import assert from "node:assert/strict";
import { test } from "node:test";
import { restartNoticeKey, restartNotices } from "./claim-stall.ts";
import { type ClaimFacts, type Reading } from "../claim-stall/stall-causes-and-claim-readings.ts";
import { readAgentSessions } from "../agents/herdr-agents.ts";

const T0 = Date.parse("2026-10-10T09:00:00Z");
const MOVING: Reading = { kind: "moving", lastMoveAt: T0 } as Reading;
const facts = (over: Partial<ClaimFacts> = {}) => ({ row: 4001, session: "worker-9", branch: "agent/x-4001", title: "row 4001", ...over }) as ClaimFacts;
const seen = ({ over = {}, reading = MOVING }: SeenOptions = {}) => ({ facts: facts(over), reading });
const isNone = () => false;

test("a first sighting is remembered and told nothing (a fresh start, or the first tick after this ships, is not a restart)", () => {
  const sessions = new Map([["worker-9", "aaa"]]);
  const first = restartNotices({ readings: [seen()], sessions, acked: {}, delivered: isNone });
  assert.deepEqual(first.orders, []);
  assert.deepEqual(first.after, { "worker-9/4001": "aaa" });
  const again = restartNotices({ readings: [seen()], sessions, acked: first.after, delivered: isNone });
  assert.deepEqual(again.orders, [], "the same id on the next tick");
  assert.equal(restartNotices({ readings: [seen()], sessions: new Map([["worker-9", "bbb"]]), acked: first.after, delivered: isNone }).orders.length, 1, "the twin: a new id");
});

test("a new id is ONE order: the claim-stalled cause, keyed per restart, saying the tasks are lost; re-offered until delivered, then never", () => {
  const acked = { "worker-9/4001": "aaa" };
  const restarted = new Map([["worker-9", "bbb"]]);
  const first = restartNotices({ readings: [seen()], sessions: restarted, acked, delivered: isNone });
  assert.equal(first.orders.length, 1);
  const [order] = first.orders;
  assert.equal(order.cause, "claim-stalled");
  assert.equal(order.session, "worker-9");
  assert.equal(order.causeKey, "worker-9/claim-stalled/row-4001/restart-bbb");
  assert.equal(order.causeKey, restartNoticeKey("worker-9", 4001, "bbb"));
  assert.equal(order.resume, true);
  assert.match(order.prompt, /RESTARTED/);
  assert.match(order.prompt, /background task you started before the restart is LOST/);
  assert.deepEqual(first.after, acked, "not remembered until it is delivered: a holder mid-turn right after a restart would otherwise lose it");
  const delivered = restartNotices({ readings: [seen()], sessions: restarted, acked, delivered: (key) => key === order.causeKey });
  assert.deepEqual(delivered.orders, [], "delivered: never again");
  assert.deepEqual(delivered.after, { "worker-9/4001": "bbb" });
  const next = restartNotices({ readings: [seen()], sessions: new Map([["worker-9", "ccc"]]), acked: delivered.after, delivered: (key) => key === order.causeKey });
  assert.equal(next.orders[0].causeKey, restartNoticeKey("worker-9", 4001, "ccc"), "a SECOND restart is its own notice");
});

test("a listing that failed is never read as a restart, and a session herdr does not list keeps its memory (twin: a listed new id)", () => {
  const acked = { "worker-9/4001": "aaa" };
  const failed = restartNotices({ readings: [seen()], sessions: null, acked, delivered: isNone });
  assert.deepEqual(failed.orders, []);
  assert.deepEqual(failed.after, acked);
  const absent = restartNotices({ readings: [seen()], sessions: new Map([["worker-1", "zzz"]]), acked, delivered: isNone });
  assert.deepEqual(absent.orders, []);
  assert.deepEqual(absent.after, acked, "`goneReading` owns an absent session");
  assert.equal(restartNotices({ readings: [seen()], sessions: new Map([["worker-9", "bbb"]]), acked, delivered: isNone }).orders.length, 1);
});

test("a `Claimed-nothing:` claim is never told; a row nudged or released this tick is not told twice (twin: moving)", () => {
  const acked = { "worker-9/4001": "aaa" };
  const restarted = new Map([["worker-9", "bbb"]]);
  assert.deepEqual(restartNotices({ readings: [seen({ over: { nothing: true } })], sessions: restarted, acked, delivered: isNone }).orders, []);
  for (const kind of ["nudge", "nudged", "release", "vacating"]) {
    assert.deepEqual(restartNotices({ readings: [seen({ reading: { kind } as Reading })], sessions: restarted, acked, delivered: isNone }).orders, [], kind);
  }
  assert.equal(restartNotices({ readings: [seen({ reading: { kind: "idle-watch" } as Reading })], sessions: restarted, acked, delivered: isNone }).orders.length, 1,
    "an idle holder not yet at the figure IS told: it restarted and is waiting for a notice that cannot come");
});

test("the memory carries only the rows still claimed, so it cannot grow", () => {
  const acked = { "worker-9/4001": "aaa", "worker-9/3999": "old", "worker-3/12": "zzz" };
  const after = restartNotices({ readings: [seen()], sessions: new Map([["worker-9", "aaa"]]), acked, delivered: isNone }).after;
  assert.deepEqual(after, { "worker-9/4001": "aaa" });
});

import type { SeenOptions } from "./claim-stall-restart-notice.types.ts";
test("readAgentSessions: name to session id, an agent without an id left out, and null (never an empty map) when herdr could not be asked", () => {
  const listing = JSON.stringify({ result: { agents: [
    { name: "worker-9", agent: "claude", agent_session: { value: "bbb" } }, { name: "ceo", agent: "claude", agent_session: { value: "ccc" } },
    { name: "worker-4", agent: "claude" }, { agent: "claude", agent_session: { value: "ddd" } },
  ] } });
  assert.deepEqual([...readAgentSessions({ run: () => listing })!], [["worker-9", "bbb"], ["ceo", "ccc"]]);
  assert.equal(readAgentSessions({ run: () => { throw new Error("no herdr"); } }), null);
  assert.equal(readAgentSessions({ run: () => "not json" }), null);
  assert.equal(readAgentSessions({ run: () => JSON.stringify({ result: {} }) }), null);
  assert.deepEqual([...readAgentSessions({ run: () => JSON.stringify({ result: { agents: [] } }) })!], [], "[] is an answer: herdr listed nobody");
});
