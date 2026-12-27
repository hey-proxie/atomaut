/** The ready queue's orders: who is offered a ready row (the pool, a lane owner, or the fleet batch), and when an empty shelf is stocked. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { ownerOf, NOT_PICKABLE, NOT_STARTABLE, ROUTED_TO, PARKED_LABEL } from "../../work-gate/vocabulary.ts";
import { readReadyRows, readPromotableRows } from "../../work-gate/reads.ts";
import { NEEDS_CHAIRMAN_LABEL as CHAIRMAN_LABEL } from "../../project/project-vocabulary.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { testEach } from "../../lib/test-each.ts";
import { connectionOf, readsRowsByLabel } from "../row-state/rows-by-label-fixtures.ts";
import type { FakeRow } from "../row-state/rows-by-label-fixtures.types.ts";
import { promotableNumbers } from "./gate-builders-fixture.ts";
import type { NumberedRow } from "./index.types.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

/**
 * `fleet-gated` ROUTES WORK; IT DOES NOT HIDE IT.
 *
 * The label's own definition on GitHub is "Acceptance needs the fleet or the lab; ORCHESTRATOR RUNS IT".
 * `NOT_PICKABLE` was read as a property of the ROW, so the label that says whose work it is also hid the
 * row from that session -- and `laneBacklogOrders` iterated lanes, which routed rows do not have.
 *
 * MEASURED 2026-09-19 with the fleet 10/10 ready, consistent, zero recoveries: `orchestrator` idle,
 * seven `lane:orchestrator` rows open, ZERO visible to the cause. Twelve `fleet-gated` rows in total.
 * And the deadlock that keeps it that way: #914 -- "a nightly fleet capture batch for every fleet-gated
 * row" -- is itself `fleet-gated`.
 * @param n the row's issue number
 * @param extra further label names the row carries
 */
const gated = (n: number, ...extra: string[]) => ({ number: n,
  labels: [{ name: "backlog" }, { name: "fleet-gated" }, ...extra.map((name) => ({ name }))] });

test("a LANE beats a routing label, because only one of them is access control", () => {
  assert.equal(ownerOf(gated(1, "lane:ceo")), "ceo");
  assert.equal(ownerOf(gated(2, "lane:orchestrator")), "orchestrator");
});

test("routing says WHOSE the work is, never that it can start", () => {
  const read = (rows: unknown[]) => {
    const got = readPromotableRows(() => connectionOf(rows as FakeRow[]));
    assert.ok(got !== null, "the fixture read must not be refused");
    return got;
  };
  assert.deepEqual(read([gated(914)]).map((r: NumberedRow) => r.number), [914]);
  assert.deepEqual(read([gated(1042, "blocked")]), [], "blocked hides it from its owner too");
  assert.deepEqual(read([gated(44, "epic")]), [], "an epic is a container, not work, for anyone");
  assert.deepEqual(read([gated(1567, "in-progress")]), [], "and a claimed row is somebody's already");
});

test("NOT_PICKABLE now names meta too (#1804), and NOT_STARTABLE is still derived from it", () => {
  assert.deepEqual(NOT_PICKABLE, ["blocked", "fleet-gated", "epic", "disputed", "decision",
    "awaiting-merge", "review-only", "meta", "in-progress"], "the POOL's view moved once, on purpose");
  assert.deepEqual(NOT_STARTABLE,
    NOT_PICKABLE.filter((n: string) => !Object.hasOwn(ROUTED_TO, n) && n !== "decision"));
  assert.ok(!NOT_STARTABLE.includes("fleet-gated"));
  assert.ok(!NOT_STARTABLE.includes("decision"), "a decision must still reach whoever owns it");
  assert.ok(NOT_STARTABLE.includes("blocked"), "routing subtracts only what it routes");
  assert.ok(NOT_STARTABLE.includes("meta"), "a meta row is not routed, so it stays excluded for everyone");
});

test("a backlog+meta row is not promotable (#1804): #20 stopped re-asking a settled judgment", () => {
  const read = (rows: unknown[]) => {
    const got = readPromotableRows(() => connectionOf(rows as FakeRow[]));
    assert.ok(got !== null, "the fixture read must not be refused");
    return got;
  };
  const dailyReport = { number: 20, labels: [{ name: "backlog" }, { name: "meta" }] };
  assert.deepEqual(read([dailyReport]), [], "a container/process row has no Region/Acceptance to promote");
});

testEach("a backlog row carrying needs:chairman is not promotable (#2604): nobody but the chairman can move it", [
  { name: "needs:chairman (#2604)", label: CHAIRMAN_LABEL, stock: "a needs:chairman row is not stock" },
  { name: "parked (#2653)", label: PARKED_LABEL, stock: "a parked row is not stock" },
], (scenario) => {
  const base = [{ name: "backlog" }, { name: "lane:any" }];
  const shelved = { number: 9001, labels: [...base, { name: scenario.label }], blockedBy: { nodes: [] } };
  const startable = { number: 9002, labels: base, blockedBy: { nodes: [] } };
  assert.deepEqual(promotableNumbers([shelved]), [], scenario.stock);
  assert.deepEqual(promotableNumbers([startable]), [9002], "the row without the label is counted exactly as before");
  assert.deepEqual(promotableNumbers([shelved, startable]), [9002], "only the labelled row of a mixed shelf is dropped");
});

test("#2791: readReadyRows asks for `body`, so the gate reads the same field the claim does", () => {
  const calls: string[][] = [];
  readReadyRows((commandArguments: string[]) => {
    calls.push(commandArguments);
    return connectionOf([]);
  });
  assert.deepEqual(readsRowsByLabel(calls[0]), { label: "ready", state: "OPEN" });
  const selection = /nodes\{(.*)\}\}\}\}$/.exec(String(calls[0].find((commandArgument) => commandArgument.startsWith("query="))))?.[1] ?? "";
  assert.match(selection, /(^| )body( |$)/);
});
