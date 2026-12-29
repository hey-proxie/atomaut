/** module: HEY-532 -- a run that waits for free boxes is woken with boxes no other run is given */
import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { testEach } from "../../../lib/test-each.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { workingNote } from "../../board-view/pull-status-and-notes/run-notes.ts";
import { poolWorkSettled } from "../../pool-settle/pool-settled-fixture.ts";
import { logEvent } from "../../queue/run-log.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { herdrName } from "../pool.ts";
import { poolFixture } from "../pool-fixture.ts";
import type { FleetShape, ReadFleet, WaitingOptions } from "./pool-wait-boxes.types.ts";

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 28, 5, 0, 0);
const flush = () => poolWorkSettled();
const BOXES = Array.from({ length: 11 }, (_, index) => `a11y-worker-${index + 1}`);

/** Eleven boxes; all but the ones `free` names are held by A11-1046. */
const holding = (...free: string[]): Readonly<Record<string, string>> => Object.fromEntries(BOXES.filter((box) => !free.includes(box)).map((box) => [box, "A11-1046"]));

const listing = ({ held = {}, trials = {}, out = {} }: FleetShape): string => JSON.stringify({
  at: "2026-12-28T05:00:00Z", queue: [],
  leases: Object.entries(held).map(([box, label]) => ({ holder: `fleet-jobs:${box}`, kind: "capture", label, boxes: [box] })),
  boxes: BOXES.map((box) => ({ box, out: out[box] ?? null, trial: trials[box] ?? null })),
});

test("HEY-532: two of eleven boxes free wakes a run that waits for 1 and not one that waits for 3", async () => {
  const fleet = { held: holding("a11y-worker-7", "a11y-worker-10") };
  const one = await waiting({ "NBF-1": 1 }, () => fleet);
  await one.passes(3);
  assert.equal(one.prompts("NBF-1").length, 1);
  assert.match(one.prompts("NBF-1")[0], /^What you waited on has finished: 1 free box: use a11y-worker-7, kept for you for 10 minutes\. Act on it.*unless a box named here was taken before you leased it: then declare the same fleetBoxes wait again\.$/);
  const three = await waiting({ "NBF-1": 3 }, () => fleet);
  await three.passes(3);
  assert.deepEqual(three.prompts("NBF-1"), []);
  assert.match(three.card("NBF-1"), /^Waiting on 3 free boxes \(2 free, 9 boxes held by A11-1046\), until /);
});

test("HEY-532: a box on another ticket's trial does not count as free, and one on the run's own trial does", async () => {
  const held = holding("a11y-worker-7");
  const other = await waiting({ "NBF-1": 1 }, () => ({ held, trials: { "a11y-worker-7": "A11-1060" } }));
  await other.passes(3);
  assert.deepEqual(other.prompts("NBF-1"), []);
  assert.match(other.card("NBF-1"), /^Waiting on 1 free box \(0 free, 10 boxes held by A11-1046, 1 on another ticket's trial\)/);
  const own = await waiting({ "NBF-1": 1 }, () => ({ held, trials: { "a11y-worker-7": "NBF-1" } }));
  await own.passes(3);
  assert.equal(own.prompts("NBF-1").length, 1);
});

test("HEY-532: two runs that wait for one box are not both woken for it: the second stays waiting until the 10 minutes pass", async () => {
  const run = await waiting({ "NBF-1": 1, "NBF-2": 1 }, () => ({ held: holding("a11y-worker-7") }));
  await run.passes(3);
  assert.equal(run.prompts("NBF-1").length + run.prompts("NBF-2").length, 1, "one prompt for one box");
  const [winner, loser] = run.prompts("NBF-1").length === 1 ? ["NBF-1", "NBF-2"] : ["NBF-2", "NBF-1"];
  assert.match(run.card(loser), new RegExp(String.raw`^Waiting on 1 free box \(1 free, kept for ${winner}, 10 boxes held by A11-1046\)`));
  assert.equal(run.entry(loser).working?.woke, undefined);
  run.restartPool();
  run.writeOutcome(winner, [{ fleetJob: "fj-1" }]);
  await run.passes(3);
  assert.deepEqual(run.entry(winner).working?.boxesGiven?.boxes, ["a11y-worker-7"], "kept through the woken worker's newer note");
  assert.equal(run.prompts(loser).length, 0, "nor after a restart");
  await run.passes(8);
  assert.equal(run.prompts(loser).length, 1, "the box was not taken in 10 minutes");
});

test("HEY-532: a box wait and another item must both hold in the same reading", async () => {
  let fleet: FleetShape = { held: holding("a11y-worker-7") };
  let leaseState: "OPEN" | "MERGED" = "OPEN";
  const url = "https://github.com/o/r/pull/1";
  const run = await waiting({ "NBF-1": 1 }, () => fleet, { extra: [{ pullRequest: url, until: "merged" }], pullState: () => leaseState });
  await run.passes(3);
  assert.deepEqual(run.prompts("NBF-1"), []);
  fleet = { held: holding() };
  leaseState = "MERGED";
  await run.passes(3);
  assert.deepEqual(run.prompts("NBF-1"), [], "the box was taken before the pull request merged");
  fleet = { held: holding("a11y-worker-3") };
  await run.passes(3);
  assert.equal(run.prompts("NBF-1").length, 1);
});

test("HEY-532: the same wait declared again after the given box was taken wakes the run with another; while the box is still free it is a repeat", async () => {
  let fleet: FleetShape = { held: holding("a11y-worker-7") };
  const run = await waiting({ "NBF-1": 1 }, () => fleet);
  await run.passes(3);
  fleet = { held: holding("a11y-worker-9") };
  run.writeOutcome("NBF-1", [{ fleetBoxes: 1 }]);
  await run.passes(3);
  assert.equal(run.prompts("NBF-1").length, 2);
  assert.match(run.prompts("NBF-1")[1], /use a11y-worker-9/);
  assert.equal(run.entry("NBF-1").working?.stalled, undefined);
  run.writeOutcome("NBF-1", [{ fleetBoxes: 1 }]);
  await run.passes(3);
  assert.equal(run.prompts("NBF-1").length, 2);
  assert.match(run.entry("NBF-1").working?.stallReason ?? "", /^re-declared a wait that had already ended: 1 free box/);
});

test("HEY-532: a prompt herdr refuses keeps no box", async () => {
  const run = await waiting({ "NBF-1": 1 }, () => ({ held: holding("a11y-worker-7") }), { refuse: true });
  await run.passes(1);
  assert.equal(run.entry("NBF-1").working?.wakeTries, 1);
  assert.equal(run.entry("NBF-1").working?.boxesGiven, undefined);
});

test("HEY-572: with a box free, a filled run's box wait stays pending while a person's run waits on a fleet job, and it is given the box once that wait ends", async () => {
  let job = "running";
  const run = await waiting({ "NBF-1": 1, "NBF-2": 1 }, () => ({ held: holding("a11y-worker-7") }), { filled: ["NBF-1"], person: { key: "NBF-2", waitingOn: [{ fleetJob: "fj-1" }] }, jobState: () => job });
  await run.passes(3);
  assert.deepEqual(run.prompts("NBF-1"), []);
  assert.match(run.card("NBF-1"), /^Waiting on 1 free box \(1 free, kept for NBF-2, 10 boxes held by A11-1046\), until /);
  job = "done";
  await run.passes(3);
  assert.equal(run.prompts("NBF-1").length, 1);
});

testEach("HEY-572: a person's fleet job that ended, well or not, keeps no box, though the run still waits on another item", [
  { name: "done", state: "done" },
  { name: "failed", state: "failed" },
], async ({ state }) => {
  const waitingOn = [{ fleetJob: "fj-1" }, { pullRequest: "https://github.com/o/r/pull/1", until: "merged" }];
  const run = await waiting({ "NBF-1": 1, "NBF-2": 1 }, () => ({ held: holding("a11y-worker-7") }), { filled: ["NBF-1"], person: { key: "NBF-2", waitingOn }, jobState: () => state, pullState: () => "OPEN" });
  await run.passes(3);
  assert.equal(run.prompts("NBF-1").length, 1);
});

test("HEY-572: a person's named box keeps only that box from a filled run", async () => {
  const run = await waiting({ "NBF-1": 1, "NBF-2": 1 }, () => ({ held: holding("a11y-worker-3", "a11y-worker-7") }), { filled: ["NBF-1"], person: { key: "NBF-2", waitingOn: [{ fleetBoxes: ["a11y-worker-3", "a11y-worker-4"] }] } });
  await run.passes(3);
  assert.equal(run.prompts("NBF-1").length, 1);
  assert.match(run.prompts("NBF-1")[0], /use a11y-worker-7/);
});

/**
 * Each run of `waits` wrote `working` declaring a box wait, and went idle.
 * @param waits how many boxes each run waits for, by key
 * @param fleet the fleet at each read
 * @param more further items, the state of a waited-on pull request, whether herdr refuses prompts, the keys the idle fill queued, and what a person's run waits on in place of boxes
 * @param more.extra further items of the first run's wait
 * @param more.pullState what the code host says of a pull request
 * @param more.refuse whether herdr refuses every prompt
 * @param more.filled the keys the idle fill queued
 * @param more.person a run that waits on these items in place of boxes
 * @param more.jobState what the fleet says of a waited-on job
 */
async function waiting(waits: Readonly<Record<string, number>>, fleet: ReadFleet, { extra = [], pullState, refuse = false, filled = [], person, jobState = () => "running" }: WaitingOptions = {}) {
  let clock = T0;
  const keys = Object.keys(waits);
  const made = poolFixture({ keys, now: () => clock });
  for (const key of filled) made.store.set(logEvent(made.store.get(), key, { at: T0, body: { kind: "queued", model: "sonnet", effort: "high", planFirst: false, by: "board", reason: "idle-fill" } }));
  const codeHost = { ...createFakeCodeHost(), ...(pullState !== undefined && { readPullState: async () => pullState() }) };
  const restart = () => made.restart({ codeHost, ...(refuse && { herdr: refusingPrompts }), waitSeams: { fleetLeases: async () => listing(fleet()), fleetJobStatus: async () => JSON.stringify({ state: jobState() }) } });
  const refusingPrompts = (arguments_: string[]) => {
    if (arguments_.includes("prompt")) throw new Error("the pane is busy");
    return made.herdr.run(arguments_);
  };
  let pool = restart();
  const writeOutcome = (key: string, waitingOn: object[]) => {
    const file = join(ticketDirectory(made.settings, key), "outcome.json");
    writeFileSync(file, JSON.stringify({ kind: "working", reason: "waiting for boxes", waitingOn }));
    utimesSync(file, new Date(clock), new Date(clock));
  };
  await pool.tick();
  const setAll = (status: string) => {
    for (const key of keys) made.status.set(herdrName(key), status);
  };
  setAll("working");
  await pool.tick();
  for (const key of keys) writeOutcome(key, key === person?.key ? person.waitingOn : [{ fleetBoxes: waits[key] }, ...extra]);
  setAll("idle");
  await pool.tick();
  await flush();
  const prompts = (key: string) => made.herdr.calls.filter((arguments_) => arguments_.includes("prompt") && arguments_.includes(made.entry(key).pane ?? "")).map((arguments_) => String(arguments_.at(-1)));
  const pass = async () => { clock += MIN; await pool.tick(); await flush(); };
  const passes = async (count: number) => { for (let i = 0; i < count; i += 1) await pass(); };
  return { ...made, prompts, passes, writeOutcome, restartPool: () => { pool = restart(); }, card: (key: string) => workingNote(made.entry(key))?.text ?? "" };
}
