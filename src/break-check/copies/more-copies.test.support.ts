/**
 * A made-up trial of break-check on a lease of 2, on a clock the test moves (HEY-533): the real trials, the watch over the copies and the cores held, over runs of 4 seconds and copies looked at every second, whose readings
 * are what each copy is said to do of its quota.
 */
import assert from "node:assert/strict";

import { hasFeatures } from "../../plugins/has-features.ts";
import { heldBy } from "../host-share/held-cores.ts";
import type { Every, Held } from "../host-share/held-cores.types.ts";
import type { Fault, Run, RunRequest } from "../index.types.ts";
import { runTrials } from "../trials.ts";
import type { Helpers, Team } from "../trials.types.ts";
import { CopyUse } from "./copy-use.ts";
import type { Reading } from "./copy-use.types.ts";
import { CopyWatch } from "./copy-watch.ts";
import type { Ending, LookedAtHost, MadeUpHost, MadeUpTrial } from "./more-copies.test.support.types.ts";

const MB = 1024 ** 2;
const GB = 1024 * MB;
export const LEASE = 2;
const RUN_MS = 4000;
const LOOK_MS = 1000;
const TURNS = 20;

/** A trial of `faults` faults whose copies each do what `copy` says, looked at when `isLooked`: the time the made-up clock took, the most copies that ran at once, the faults tried, what was said and the waits. */
export async function madeUpTrial({ copy, isLooked, faults = 40 }: MadeUpTrial) {
  const host: MadeUpHost = { now: 0, nextLook: LOOK_MS, look: undefined, running: new Map(), pending: [], said: [], count: 0, most: 0 };
  const { watch, run } = madeUpCheck(host, copy);
  const helpers: Helpers = { join: (team: Team) => watch.join(team), isWanted: () => watch.isWanted(), prepare: async () => true };
  const fault: Fault = { file: "src/a.ts", line: 1, words: "w", start: 0, end: 1, text: "b" };
  const trials = runTrials({ faults: Array.from({ length: faults }, () => fault), tests: { "src/a.ts": [{ test: "src/a.test.ts", distance: 1 }] }, jobs: LEASE, deadline: Infinity, now: () => host.now, run, ...(isLooked && { helpers }) });
  const { tried } = await drivenTo(host, trials);
  return { tookMs: host.now, most: host.most, tried: tried.length, said: host.said, waits: watch.waits() };
}

/** The watch over the copies on `host`, each doing what `copy` says, and what runs them. */
function madeUpCheck(host: MadeUpHost, copy: MadeUpTrial["copy"]) {
  const environment = { ATOMAUT_BUDGET_JOBS: String(LEASE), ATOMAUT_BUDGET_MEMORY: String(3 * GB), ATOMAUT_BUDGET_SHARE: JSON.stringify({ most: LEASE }) };
  const say = (words: string): void => void host.said.push(words);
  const held = heldBy({ environment, copies: LEASE, say, now: () => host.now, ask: async (_running, jobs = LEASE) => jobs });
  const use = new CopyUse({ read: readerOf(host, copy), now: () => host.now, everyMs: LOOK_MS });
  const watch = new CopyWatch({ use, held, say, bookedBytesPerCore: 1.5 * GB, everyMs: LOOK_MS, every: timerOf(host) });
  return { watch, run: runOn(host, held, watch) };
}

const timerOf = (host: MadeUpHost): Every => (_ms, look) => {
  Object.assign(host, { look });
  return () => void Object.assign(host, { look: undefined });
};

/** A run on `host` that takes its part of the cores `held`, is told to `watch` and ends after 4 made-up seconds with every test passed. */
const runOn = (host: MadeUpHost, held: Held, watch: CopyWatch): Run => async ({ job, files }: RunRequest) => {
  const part = await held.take(job >= LEASE ? "further" : "first");
  const scope = startedOn(host, part.quotaPercent / 100);
  watch.started(scope, files);
  await new Promise<void>((done) => void host.pending.push({ at: host.now + RUN_MS, done }));
  watch.ended(scope, { isMemoryStopped: false });
  host.running.delete(scope);
  part.release();
  return { stopped: null, wallMs: RUN_MS, report: { tests: files.map((testPath) => ({ testPath, fullName: "t", status: "pass" })) } };
};

/** The scope of a copy of `quota` cores that starts on `host` now. */
function startedOn(host: MadeUpHost, quota: number): string {
  const scope = `copy-${host.count}`;
  host.running.set(scope, { since: host.now, quota });
  Object.assign(host, { count: host.count + 1, most: Math.max(host.most, host.running.size) });
  return scope;
}

const readerOf = (host: MadeUpHost, copy: MadeUpTrial["copy"]) => async (scope: string): Promise<Reading | null> => {
  const each = host.running.get(scope);
  if (each === undefined) return null;
  const { cpu, stall } = copy(each.quota);
  const micros = (host.now - each.since) * 1000;
  return { cpuMicros: cpu * micros, cpuStallMicros: stall * micros, ioStallMicros: 0, heldBytes: 100 * MB };
};

/** What `trials` answers, once the clock of `host` has been moved from one look or end of a run to the next until it does. */
async function drivenTo<T>(host: MadeUpHost, trials: Promise<T>): Promise<T> {
  const state: Ending = { isDone: false };
  const done = ending(trials, state);
  await settled();
  while (!state.isDone) {
    moveOn(host);
    await settled();
  }
  return done;
}

async function settled(): Promise<void> {
  for (let turn = 0; turn < TURNS; turn++) await new Promise<void>((done) => setImmediate(done));
}

async function ending<T>(trials: Promise<T>, state: Ending): Promise<T> {
  const answer = await trials;
  Object.assign(state, { isDone: true });
  return answer;
}

/** Move the clock of `host` to its next look, or to the end of the runs that end first. */
function moveOn(host: MadeUpHost): void {
  const ends = Math.min(...host.pending.map(({ at }) => at));
  if (hasFeatures(host, "look") && host.nextLook <= ends) return lookNext(host);
  assert.ok(Number.isFinite(ends), "the trial waits for nothing");
  Object.assign(host, { now: ends });
  endRuns(host, ends);
}

function lookNext(host: LookedAtHost): void {
  Object.assign(host, { now: host.nextLook, nextLook: host.nextLook + LOOK_MS });
  host.look();
}

function endRuns(host: MadeUpHost, at: number): void {
  const due = host.pending.filter((each) => each.at <= at);
  const later = host.pending.filter((each) => each.at > at);
  host.pending.splice(0, host.pending.length, ...later);
  for (const run of due) run.done();
}
