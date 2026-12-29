/** HEY-581: the arithmetic of the cores a command that named none books, by what it was seen to use */
import assert from "node:assert/strict";
import { test } from "node:test";

import { commandKey, learntKey } from "../host-pressure/peaks.ts";
import type { Busiest, Peak, Peaks } from "../host-pressure/peaks.types.ts";
import { bookedCoresWords, learntCores, learntLines, learntLineWords } from "./learnt-cores.ts";
import type { LearntCores } from "./learnt-cores.types.ts";

const ASK = { name: "check-changed" };

/** The peak of the run at `at` whose busiest stretch was `busiest`. */
const peakOf = (busiest: Busiest | undefined, at: number): Peak => ({ memoryBytes: 1, cores: 1, at, ...(busiest !== undefined && { busiest }) });

/** A run that used `cores` of the cores it had, `of`. */
const run = (cores: number, of: number = 11): Busiest => ({ cores, of });

const learntOf = (...runs: (Busiest | undefined)[]): LearntCores | null => learntCores(peaksOf(runs), ASK);

const booked = (...runs: (Busiest | undefined)[]): number | undefined => learntOf(...runs)?.cores;

/** The peaks under `key` of a command whose runs, oldest first, had the busiest stretches `runs`; a run with none has no figure. */
function peaksOf(runs: readonly (Busiest | undefined)[], key: string = commandKey(ASK.name)): Peaks {
  const peaks = runs.map(peakOf);
  return { [key]: peaks };
}

test("HEY-581: the highest of the last runs plus one core is booked, a quarter of a core over a whole one not rounded up", () => {
  assert.deepEqual(learntOf(run(2.1), run(2.6), run(1)), { cores: 4, used: 2.6, runs: 3 });
  assert.equal(booked(run(1.02), run(1), run(1)), 2);
  assert.equal(booked(run(1.3), run(1), run(1)), 3);
});

test("HEY-581: fewer than 3 runs with a figure say nothing", () => {
  assert.equal(learntCores({}, ASK), null);
  assert.equal(booked(run(2), run(2)), undefined);
  assert.equal(booked(run(2), undefined, run(2)), undefined);
});

test("HEY-581: a run that used over 80% of what it had books twice that next, and only the newest does", () => {
  assert.deepEqual(learntOf(run(1), run(1), run(3.9, 4)), { cores: 8, used: 3.9, runs: 3, limit: 4 });
  assert.equal(booked(run(1), run(1), run(3.2, 4)), 4);
  assert.equal(booked(run(1), run(3.9, 4), run(1)), 5);
});

/** A run that used `cores` of 4 while its quota stopped it. */
const stopped = (cores: number): Busiest => ({ cores, of: 4, held: true });

test("HEY-581: a run its quota stopped is left out, unless it used over 80% of what it had", () => {
  assert.equal(booked(run(2), run(2), stopped(2)), undefined);
  assert.equal(booked(run(2), run(2), run(2), stopped(3.2)), 3);
  assert.equal(booked(run(2), run(2), stopped(3.8)), 8);
});

test("HEY-581: a high run counts while it is among the last 5 and not after", () => {
  const low = run(1);
  assert.equal(booked(run(6), low, low, low, low), 7);
  assert.equal(booked(run(6), low, low, low, low, low), 2);
});

test("HEY-581: the history is that of what the command is, else that of its name", () => {
  const peaks = { ...peaksOf([run(5), run(5), run(5)], learntKey("sh all.sh")), ...peaksOf([run(1), run(1), run(1)]) };
  assert.equal(learntCores(peaks, { ...ASK, command: "sh all.sh" })?.cores, 6);
  assert.equal(learntCores(peaks, { ...ASK, command: "sh other.sh" })?.cores, 2);
});

test("HEY-581: the words say the most used, over how many runs, or that the last run was at its limit", () => {
  assert.equal(bookedCoresWords(4, { had: 11, used: 2.61, runs: 5 }), "books 4 of 11 free cores: used at most 2.6 in its last 5 runs");
  assert.equal(bookedCoresWords(8, { had: 11, used: 3.9, runs: 3, limit: 4 }), "books 8 of 11 free cores: its last run used 3.9 of the 4 it had");
});

test("HEY-581: a lease is said to hold what was learnt only while it holds fewer than it would have had and is not parked", () => {
  const lease = { id: "l", unit: "agent-org-run-HEY_1", name: "check-changed", jobs: 4, memoryBytes: 1, pid: 1, at: 0, baselineBytes: 0, learnt: { had: 11, used: 2.6, runs: 5 } };
  assert.deepEqual(learntLines([lease]).map(learntLineWords), ["check-changed (HEY-1) books 4 of 11 free cores: used at most 2.6 in its last 5 runs"]);
  assert.deepEqual(learntLines([{ ...lease, jobs: 11 }, { ...lease, jobs: 0, parked: { jobs: 4, memoryBytes: 1 } }, { ...lease, learnt: undefined }]), []);
});

test("HEY-581: a service's lease is named by its service", () => {
  const lease = { id: "l", unit: null, service: "nightly.service", name: "check-changed", jobs: 4, memoryBytes: 1, pid: 1, at: 0, baselineBytes: 0, learnt: { had: 11, used: 2.6, runs: 5 } };
  assert.match(learntLines([lease]).map(learntLineWords).join("\n"), /^check-changed \(nightly\.service\) books 4 of 11 /);
});
