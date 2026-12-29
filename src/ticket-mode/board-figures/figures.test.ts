// @ts-check
/** HEY-338: each of the board's figures, and the one reason each queued ticket is counted under */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { writeRequest } from "../failure-alerts/remote-write.ts";
import { hostSample } from "../host-pressure/samples.test.support.ts";
import type { Entry, Queue, WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { lease } from "./budget-figures.test.support.ts";
import { boardFigures, HOLD_REASONS } from "./figures.ts";
import type { FigureReads, HoldCase } from "./figures.types.ts";

const NOW = 10_000_000;

const running = (key: string, over: Partial<Entry> = {}): Entry => entry(key, { phase: "running", ...over });

/** An entry of ticket `key`, queued and read, so nothing holds it, with `over`. */
function entry(key: string, over: Partial<Entry> = {}): Entry {
  return { ticket: { key, title: `secret title of ${key}`, description: "secret text" } as Entry["ticket"], repos: [], model: "sonnet", effort: "high", phase: "queued", queuedAt: 0, blockers: [], blockersReadAt: NOW, paths: [], ...over } as Entry;
}

function readsOf(queue: Partial<Queue>, over: Partial<FigureReads> = {}): FigureReads {
  return { queue: { entries: [], max: 8, paused: false, ...queue }, now: NOW, load: 1, cores: 16, reviewing: 0, isStartShut: false, host: undefined, waits: [], earlier: new Map(), ...over };
}
const held = (reads: FigureReads, reason: string): number | undefined => figure(reads, "atomaut_tickets_held", { reason });

/** The value of the run figure of `state` in `reads`. */
const runs = (reads: FigureReads, state: string): number | undefined => figure(reads, "atomaut_runs", { state });

/** The value of the figure `name` of `reads` with the labels `labels`. */
function figure(reads: FigureReads, name: string, labels: Record<string, string> = {}): number | undefined {
  return boardFigures("h", reads).find((sample) => sample.labels.__name__ === name && Object.entries(labels).every(([key, value]) => sample.labels[key] === value))?.value;
}

const writer = (over: Partial<WriterRun>): WriterRun => ({ id: "w1", phase: "running", ...over }) as WriterRun;

test("HEY-338: slots used counts a batch once, the publish run and a writer run", () => {
  const entries = [running("A", { batch: "b" }), running("B", { batch: "b" }), running("C"), entry("D")];
  const reads = readsOf({ entries, publish: { phase: "running" } as Queue["publish"], writers: [writer({})] });
  assert.equal(figure(reads, "atomaut_slots_used"), 4);
});

test("HEY-338: slots total is the queue's max", () => {
  assert.equal(figure(readsOf({ max: 5 }), "atomaut_slots_total"), 5);
});

test("HEY-338: a run is working unless it waits, and the two add up to the slots used", () => {
  const entries = [running("A"), running("B", { waiting: true }), running("C", { working: { waiting: true } as Entry["working"] }), running("D", { batch: "b" }), running("E", { batch: "b", waiting: true })];
  const reads = readsOf({ entries, writers: [writer({ waiting: { question: "secret question", since: 0 } })] });
  assert.equal(figure(reads, "atomaut_runs", { state: "working" }), 1);
  assert.equal(figure(reads, "atomaut_runs", { state: "waiting" }), 4);
  assert.equal(figure(reads, "atomaut_slots_used"), 5);
});

test("HEY-338: a run waiting on a question or a declared wait is counted as waiting", () => {
  const reads = readsOf({ entries: [running("A", { waiting: true })] });
  assert.equal(runs(reads, "waiting"), 1);
});

test("HEY-338: reviewing is the count of reviewers under way", () => {
  assert.equal(figure(readsOf({}, { reviewing: 2 }), "atomaut_runs", { state: "reviewing" }), 2);
});

test("HEY-338: tickets queued counts queued entries only", () => {
  const reads = readsOf({ entries: [entry("A"), entry("B"), running("C")] });
  assert.equal(figure(reads, "atomaut_tickets_queued"), 2);
});

const blocker = [{ key: "HEY-1", state: "started", status: "In Progress" }] as unknown as Entry["blockers"];
const onFit = (on: "load" | "memory" | "disk"): Partial<Entry> => ({ fitWait: { wait: "w", brief: "b", on } });

const CASES: readonly HoldCase[] = [
  { name: "a paused queue", reason: "paused", queue: { paused: true } },
  { name: "a blocker", reason: "blocked", over: { blockers: blocker } },
  { name: "a session that holds it", reason: "other", over: { sessionWait: "waits" } },
  { name: "blockers not read", reason: "other", over: { blockers: undefined } },
  { name: "a failing preflight or a drain", reason: "other", reads: { isStartShut: true } },
  { name: "a spent allowance", reason: "other", queue: { allowance: { text: "t", until: NOW + 1 } } },
  { name: "a wait saved with no kind", reason: "other", over: { fitWait: { wait: "w", brief: "b" } } },
  { name: "a load past the cores", reason: "load", reads: { load: 17 } },
  { name: "not fitting for processor", reason: "load", over: onFit("load") },
  { name: "not fitting for memory", reason: "memory", over: onFit("memory") },
  { name: "disk pressure", reason: "disk", over: onFit("disk") },
  { name: "every slot taken", reason: "slots", queue: { max: 0 } },
  { name: "nothing holding it", reason: "ready" },
];

for (const { name, reason, over, queue, reads } of CASES) {
  test(`HEY-338: a queued ticket with ${name} is counted as ${reason}, and under no other reason`, () => {
    const given = readsOf({ entries: [entry("A", over)], ...queue }, reads);
    assert.deepEqual(Object.fromEntries(HOLD_REASONS.map((each) => [each, held(given, each)])), Object.fromEntries(HOLD_REASONS.map((each) => [each, each === reason ? 1 : 0])));
    assert.equal(held(given, "nothing_queued"), 0);
  });
}

test("HEY-338: a ticket held by two reasons counts under the first: paused, then blocked, then load, then slots", () => {
  const blocked = entry("A", { blockers: blocker, ...onFit("memory") });
  assert.equal(held(readsOf({ entries: [blocked], paused: true }), "paused"), 1);
  assert.equal(held(readsOf({ entries: [blocked] }, { load: 99 }), "blocked"), 1);
  const loaded = readsOf({ entries: [entry("B")], max: 0 }, { load: 99 });
  assert.equal(held(loaded, "load"), 1);
});

test("HEY-338: nothing queued is 1 while no ticket is queued, with every other reason at 0", () => {
  const reads = readsOf({ entries: [running("A")] });
  assert.equal(held(reads, "nothing_queued"), 1);
  assert.deepEqual(HOLD_REASONS.map((reason) => held(reads, reason)), HOLD_REASONS.map(() => 0));
});

test("HEY-338: the eight reasons add up to the queued count", () => {
  const entries = [entry("A"), entry("B", { blockers: blocker }), entry("C", onFit("memory")), entry("D", { sessionWait: "s" }), running("E")];
  const reads = readsOf({ entries });
  let total = 0;
  for (const reason of HOLD_REASONS) total += present(held(reads, reason), "the count of held tickets for the reason");
  assert.equal(total, figure(reads, "atomaut_tickets_queued"));
});

test("HEY-338: no ticket's key, title or text is in the request body, and the only labels are host, state, reason and name", () => {
  const host = { sample: hostSample(), state: null, ledger: [lease({ name: "secret-1-check" })], peaks: {}, runs: 0 };
  const samples = boardFigures("h", readsOf({ entries: [entry("SECRET-1", { blockers: blocker }), running("SECRET-2")] }, { host }));
  const body = writeRequest(samples, NOW).toString("latin1");
  assert.doesNotMatch(body, /SECRET|secret/);
  assert.deepEqual([...new Set(samples.flatMap((sample) => Object.keys(sample.labels)))].toSorted((a, b) => a.localeCompare(b)), ["__name__", "host", "name", "reason", "state"]);
});

test("HEY-338: with fewer free slots than runs ready, only those the next pass starts are ready and the rest wait for a slot", () => {
  const reads = readsOf({ entries: [running("R"), entry("A"), entry("B"), entry("C")], max: 2 });
  assert.deepEqual([held(reads, "ready"), held(reads, "slots")], [1, 2]);
});

test("HEY-338: of two queued runs on the same files one is ready and the other is blocked", () => {
  const onFile = { paths: ["src/a.ts"], repos: ["o/r"] };
  const reads = readsOf({ entries: [entry("A", onFile), entry("B", onFile)] });
  assert.deepEqual([held(reads, "ready"), held(reads, "blocked")], [1, 1]);
});
