/** Each fault against the tests that reach its file, the change's own first and then nearest first, until one fails or the time of the whole run ends. It runs nothing itself: `Trials.run` does. */
import { attemptAsync } from "../lib/attempt.ts";
import type { Fault, Outcome, ReachingTest, RunEnd, Tried } from "./index.types.ts";
import type { Unrun, Verdict } from "./index/verdict.types.ts";
import type { Attempt, Batch, BatchRun, Broken, Crowded, Further, Helpers, LiveJobs, Ordering, Passing, Settled, SharedTrials, Silent, TrialResults, Trials, Turn, Unbroken, Unmade, Waiting, Working } from "./trials.types.ts";
import { observedOf, verdictOf } from "./verdict.ts";

/** The most test files of one run: the first in order are tried before the rest are loaded. */
const BATCH = 8;
/** Tests this near a file, the file's own and those that import it, are tried with the test named after it, before farther ones. */
const NEAR = 1;
/** A fault's run may take this many times what the unbroken run took (the ticket's decision of 2026-12-26). */
const TIME_FACTOR = 3;

const TIME_ENDED = "the time for the whole run ended";
const NONE_PASSES = "no test that reaches it passes without the fault";
const ALL_SKIPPED = "every test that reaches it is skipped, also with no fault";
const NONE_SKIPPED: Unrun = { names: [], unnamed: 0 };
const TOO_BUSY = "the host was too busy for its time limit";

/** Why a run that did not end by itself says nothing of a fault. */
const STOPPED: Readonly<Record<string, string>> = {
  host: "the host stopped the run",
  deadline: TIME_ENDED,
  changed: "its file changed while break-check ran: run the command again",
  paused: "the host paused break-check during the run",
};

/** Try every fault of `trials`, so many at a time as it has jobs, each against the first run of its tests before any against a second. A fault the time does not reach is `not-run`. A whole command whose unbroken run cannot be used ends the trials before any fault is settled. */
export async function runTrials(trials: Trials): Promise<TrialResults> {
  const crew = new Crew(trials);
  const { shared } = crew;
  const broken = trials.isWholeCommand ? await brokenCommandOf(shared) : undefined;
  if (broken !== undefined) return { tried: [], alreadyFailing: [], problems: [], broken };
  await crew.run();
  const alreadyFailing = [...shared.alreadyFailing].toSorted((a, b) => a.localeCompare(b));
  return { tried: shared.tried, alreadyFailing, problems: [...shared.problems] };
}

/** What the jobs of `trials` share before any has run; `live` says how many are under way. */
function sharedOf(trials: Trials, live: LiveJobs): SharedTrials {
  const onSettled = trials.helpers === undefined ? trials.onSettled : (tried: Tried) => trials.onSettled?.(tried, live());
  return { ...trials, onSettled, waiting: trials.faults.map((fault, at) => waitingOf(trials, fault, at)), tried: [], unbroken: new Map(), alreadyFailing: new Set(), problems: new Set() };
}

/** Why the command of `shared` cannot be tried against its faults, by its unbroken run, which is kept for them. None is made where no fault needs one, and the end of the whole run's time says nothing of the command. */
async function brokenCommandOf(shared: SharedTrials): Promise<Broken | undefined> {
  const files = shared.waiting.find(({ attempt }) => attempt.fault.unrunnable === undefined)?.batches[0];
  if (files === undefined || isLate(shared)) return undefined;
  const unbroken = await unbrokenOf(shared, 0, files);
  if (!("why" in unbroken) || unbroken.end?.stopped === "deadline" || isLate(shared)) return undefined;
  return { why: unbroken.why, tail: unbroken.end?.tail ?? "" };
}

/** `fault`, numbered `at`, before any of the tests of `trials` has run with it. */
function waitingOf(trials: Trials, fault: Fault, at: number): Waiting {
  const tests = trials.tests[fault.file] ?? [];
  const changed = trials.changed ?? new Set<string>();
  const unverdicted = tests.filter(({ test }) => changed.has(test)).length;
  return { at, attempt: { fault, of: tests.length, ran: 0, isSkipped: false, already: NONE_SKIPPED, unverdicted }, batches: batchesOf(tests, { file: fault.file, changed }) };
}

/** The jobs of a trial: the first ones, as many as it asked for, and the further ones that its helpers start while there is room for them. */
class Crew {
  readonly shared: SharedTrials;
  readonly #running = new Map<number, Promise<void>>();
  readonly #failures: unknown[] = [];

  constructor(trials: Trials) {
    this.shared = sharedOf(trials, () => this.#running.size);
  }

  /** Run the jobs until no fault waits and none is under way. An error in one is thrown once the others have ended. */
  async run(): Promise<void> {
    const { jobs, helpers } = this.shared;
    for (let job = 0; job < jobs; job++) this.#start(job, work);
    const leave = helpers?.join({ waiting: () => this.#waiting(), live: () => this.#running.size, add: () => this.#add(helpers) });
    while (this.#running.size > 0) await Promise.race(this.#running.values());
    leave?.();
    if (this.#failures.length > 0) throw this.#failures[0];
  }

  /** Start a further job, which asks `helpers` whether it is wanted. */
  #add(helpers: Helpers): void {
    if (this.#failures.length > 0) return;
    let job = this.shared.jobs;
    while (this.#running.has(job)) job++;
    this.#start(job, (shared) => workFurther(shared, { job, helpers }));
  }

  #start(job: number, working: Working): void {
    this.#running.set(job, this.#worked(job, working));
  }

  /** `working` in job `job` to its end, from the next turn on, so that the job counts as under way when it starts. */
  async #worked(job: number, working: Working): Promise<void> {
    const nextTurn = Promise.resolve();
    await nextTurn;
    const done = await attemptAsync(() => working(this.shared, job));
    if (!done.ok) this.#failures.push(done.error);
    this.#running.delete(job);
    this.#refill();
  }

  /** A further job that ends can leave a fault waiting with a first job gone, which then starts again. */
  #refill(): void {
    if (this.#failures.length > 0) return;
    const gone = Array.from({ length: this.shared.jobs }, (_, job) => job).filter((job) => !this.#running.has(job));
    for (const job of gone.slice(0, this.#waiting())) this.#start(job, work);
  }

  #waiting(): number {
    return this.shared.waiting.length;
  }
}

/** Run one batch after another in the job of `further` of `shared`, while its helpers want one and a fault waits. */
async function workFurther(shared: SharedTrials, further: Further): Promise<void> {
  while (further.helpers.isWanted() && !isLate(shared)) if (!(await workedOne(shared, further))) return;
}

/** Try one batch in the further job `job` of `shared`, which `helpers` make ready; false when its copy cannot be made, it is no longer wanted once that is made, or none waits. The fault is taken only then, so it waits for the others meanwhile. */
async function workedOne(shared: SharedTrials, { job, helpers }: Further): Promise<boolean> {
  if (!(await helpers.prepare(job)) || !helpers.isWanted() || isLate(shared)) return false;
  const next = shared.waiting.shift();
  if (next === undefined) return false;
  await step(shared, job, next);
  return true;
}

/** Run one batch after another of the faults that wait in `shared`, as job `job`, until none does. */
async function work(shared: SharedTrials, job: number): Promise<void> {
  for (let next = shared.waiting.shift(); next !== undefined; next = shared.waiting.shift()) await step(shared, job, next);
}

/** Try the next batch of `waiting` in job `job` of `shared`: settle its fault, or put it behind the others. */
async function step(shared: SharedTrials, job: number, waiting: Waiting): Promise<void> {
  const { at, attempt, batches } = waiting;
  const files = batches[0];
  const { unrunnable } = attempt.fault;
  if (unrunnable !== undefined) return settle(shared, at, { attempt, outcome: { kind: "not-run", why: unrunnable } });
  if (files === undefined) return settle(shared, at, { attempt, outcome: exhausted(attempt) });
  await stepWith(shared, { job, files }, waiting);
}

/** Run `files`, the first batch of `waiting`, in job `job` of `shared`. */
async function stepWith(shared: SharedTrials, { job, files }: Batch, waiting: Waiting): Promise<void> {
  const { at, attempt, batches } = waiting;
  const rest = batches.slice(1);
  const verdict = await tryBatch(shared, { job, fault: attempt.fault }, files);
  if (verdict.kind === "crowded") return retry(shared, waiting);
  const further = onward(shared, attempt, { files, verdict });
  if ("kind" in further) return settle(shared, at, { attempt, outcome: further });
  if (rest.length === 0) return settle(shared, at, { attempt, outcome: exhausted(further) });
  shared.waiting.push({ at, attempt: further, batches: rest });
}

/** Put `waiting` of `shared`, whose run the busy host's time limit stopped, behind the others, once; after a second such run its fault is not run. */
function retry(shared: SharedTrials, waiting: Waiting): void {
  const { at, attempt, isRetry } = waiting;
  if (isRetry !== true) return void shared.waiting.push({ ...waiting, isRetry: true });
  settle(shared, at, { attempt, outcome: settledBy({ kind: "not-run", why: TOO_BUSY }, attempt) });
}

function settle(shared: SharedTrials, at: number, { attempt, outcome }: Settled): void {
  const { tried } = shared;
  const settled = { fault: attempt.fault, outcome };
  tried[at] = settled;
  shared.onSettled?.(settled);
}

/** `attempt` as it goes on in `shared` after a run, or the outcome when its `verdict` settles the fault. A run of the change's own `files` that cannot be used settles nothing. */
function onward(shared: SharedTrials, attempt: Attempt, { files, verdict }: BatchRun): Attempt | Outcome {
  const isOfChanged = shared.changed?.has(files[0]) === true;
  if (verdict.kind === "passed" || verdict.kind === "blind") return afterPassing(attempt, { files, isOfChanged }, verdict);
  return isOfChanged && verdict.kind === "unusable" ? { ...attempt, setAside: verdict.why } : settledBy(verdict, attempt);
}

/** `attempt` once the run of `files` has said nothing against its fault, as `verdict` has it; `isOfChanged` when they are the change's own. */
function afterPassing(attempt: Attempt, { files, isOfChanged }: Passing, verdict: Silent): Attempt {
  const already = togetherOf(attempt.already, verdict.already);
  if (verdict.kind === "blind") return { ...attempt, already, ...(verdict.isFailing && { isFailing: true }) };
  const unverdicted = isOfChanged ? attempt.unverdicted - files.length : attempt.unverdicted;
  return { ...attempt, already, isSkipped: attempt.isSkipped || verdict.isSkipped, ran: attempt.ran + files.length, unverdicted };
}

/** The skipped tests of the `first` run and the `second`, each named one once. */
function togetherOf(first: Unrun, second: Unrun): Unrun {
  const isUncounted = first.isUncounted === true || second.isUncounted === true;
  return { names: [...new Set([...first.names, ...second.names])], unnamed: first.unnamed + second.unnamed, ...(isUncounted && { isUncounted }) };
}

/** What is said of the fault of `attempt`, which no batch is left for. */
function exhausted(attempt: Attempt): Outcome {
  const { of, ran, isSkipped, already, setAside } = attempt;
  if (of === 0) return { kind: "no-test" };
  if (ran === 0) return { kind: "not-run", why: setAside ?? nonePassWhy(attempt) };
  return setAside === undefined ? { kind: "not-caught", isSkipped, already } : partialOf(attempt);
}

/** Why no test passed without the fault: all were skipped, where `isFailing` does not say one failed and `already` has one. */
const nonePassWhy = ({ isFailing, already }: Attempt): string => (isFailing !== true && already.names.length + already.unnamed > 0 ? ALL_SKIPPED : NONE_PASSES);

const partialOf = ({ ran, of, isSkipped, unverdicted, already }: Attempt): Outcome => ({ kind: "partial", ran, of, isSkipped, unverdicted, already });

/** The test files of `tests` in the runs they are tried in: those of `changed`, then the near ones and the one named after `file` beside it, then the rest, each nearest first and no run of two of these. */
export function batchesOf(tests: readonly ReachingTest[], { file, changed }: Ordering = {}): string[][] {
  const ordered = tests.toSorted((a, b) => a.distance - b.distance || a.test.localeCompare(b.test));
  const beside = new Set(file === undefined ? [] : [".test.ts", ".test.tsx"].map((end) => file.replace(/\.tsx?$/, () => end)));
  const groupOf = ({ test, distance }: ReachingTest): number => {
    if (changed?.has(test) === true) return 0;
    return distance <= NEAR || beside.has(test) ? 1 : 2;
  };
  return [0, 1, 2].flatMap((group) => chunked(ordered.filter((each) => groupOf(each) === group)));
}

const chunked = (tests: readonly ReachingTest[]): string[][] =>
  Array.from({ length: Math.ceil(tests.length / BATCH) }, (_, index) => tests.slice(index * BATCH, (index + 1) * BATCH).map(({ test }) => test));

/** What `verdict` settles for `attempt`: the tests that passed before a run that was never made, or never used, still count. */
function settledBy(verdict: Outcome | Unmade, attempt: Attempt): Outcome {
  const outcome: Outcome = verdict.kind === "unusable" ? { kind: "not-run", why: verdict.why } : verdict;
  return outcome.kind === "not-run" && attempt.ran > 0 ? partialOf(attempt) : outcome;
}

/** What `files` say of `fault`, tried by job `job` with what `shared` holds. */
async function tryBatch(shared: SharedTrials, { job, fault }: Turn, files: readonly string[]): Promise<Verdict | Outcome | Unmade | Crowded> {
  const unbroken = await unbrokenInTime(shared, job, files);
  if ("why" in unbroken) return { kind: "unusable", why: unbroken.why };
  const timeLimitMs = TIME_FACTOR * unbroken.wallMs;
  const end = await shared.run({ job, files, fault, timeLimitMs, bail: unbroken.observed.failed.size === 0 });
  if (end.stopped === "time" && end.isCrowded === true) return { kind: "crowded" };
  if (end.stopped === "memory" || end.stopped === "time") return { kind: "limit", limit: end.stopped, limitMs: end.timeLimitMs ?? timeLimitMs };
  if (end.stopped !== null) return { kind: "not-run", why: STOPPED[end.stopped] };
  return byExit(verdictOf(unbroken.observed, observedOf(end.report)), end);
}

/** `verdict`, with the code `exit` of the run on a catch that the exit code made, and `isUnknownRunner` where the runner is not known. */
function byExit(verdict: Verdict, { exit, isUnknownRunner }: RunEnd): Verdict | Outcome {
  if (exit === undefined || verdict.kind !== "caught") return verdict;
  return { kind: "caught", exit, ...(isUnknownRunner && { isUnknownRunner }) };
}

const isLate = ({ now, deadline }: SharedTrials): boolean => now() >= deadline;

/** The unbroken run of `files` by job `job`, unless the whole run's time, which `shared` holds, ended before or while it ran. */
async function unbrokenInTime(shared: SharedTrials, job: number, files: readonly string[]): Promise<Unbroken> {
  if (isLate(shared)) return { why: TIME_ENDED };
  const unbroken = await unbrokenOf(shared, job, files);
  return isLate(shared) ? { why: TIME_ENDED } : unbroken;
}

/** The unbroken run of `files`, made once, by the job `job` of `shared` that needs it first. */
function unbrokenOf(shared: SharedTrials, job: number, files: readonly string[]): Promise<Unbroken> {
  const key = files.join("\n");
  const known = shared.unbroken.get(key) ?? runUnbroken(shared, job, files);
  shared.unbroken.set(key, known);
  return known;
}

async function runUnbroken(shared: SharedTrials, job: number, files: readonly string[]): Promise<Unbroken> {
  const end = await shared.run({ job, files, fault: null, timeLimitMs: null, bail: false });
  const observed = observedOf(end.report);
  const isBroken = end.tail !== undefined && observed.passed.size === 0;
  if (isBroken || end.stopped !== null || observed.ran === 0) return unusable(shared, end, files);
  for (const test of observed.failed) shared.alreadyFailing.add(test);
  return { observed, wallMs: end.wallMs };
}

/** Why the unbroken run of `files`, which ended as `end`, cannot be compared with, noted in `shared` unless the whole run's time ended. */
function unusable(shared: SharedTrials, end: RunEnd, files: readonly string[]): Unbroken {
  const why = unbrokenWhy(end, files);
  if (end.stopped !== "deadline") shared.problems.add(`${why}${tailWords(end)}`);
  return { why, end };
}

const tailWords = ({ tail }: RunEnd): string => (tail === undefined ? "" : `; the last lines it printed:\n\n\`\`\`\n${tail}\n\`\`\``);

function unbrokenWhy(end: RunEnd, files: readonly string[]): string {
  if (end.stopped === null && end.report?.isAllSkipped === true) return `every test of ${files.join(", ")} was skipped`;
  if (end.stopped === "memory") return `the unbroken run of ${files.join(", ")} reached the memory limit: pass a larger --memory`;
  if (end.stopped !== null) return STOPPED[end.stopped] ?? "the unbroken run was stopped";
  if (end.tail !== undefined) return `the unbroken run of ${files.join(", ")} failed or ran no test`;
  return `the unbroken run of ${files.join(", ")} gave no test result`;
}
