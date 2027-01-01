/**
 * The trials of a run, some at a time. The first limit reached stops new starts, and every trial that was asked for has its row, with why it did not run.
 */
import { existsSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { planHash } from "../plan.ts";
import type { Results, Trial } from "../results.types.ts";
import { checkoutArm } from "./arms.ts";
import { fakeBuilder, liveBuilder } from "./builders.ts";
import { holdoutUses, logHoldoutUse } from "./holdout.ts";
import { prepareCase } from "./prepare.ts";
import { launcher } from "./processes.ts";
import type { Arm, CaseInput, Job, Pinned, Planned, Prepared, PreparedCases, RunContext, RunHost, Runnable, Running, RunOptions, Turn } from "./run.types.ts";
import { spendOf } from "./spend.ts";
import { git } from "./task-tree.ts";
import { runTrial } from "./trial.ts";
import { toolchainOf } from "./wall.ts";

const ARMS = ["baseline", "candidate"] as const;
const FAKE_MODEL = "fake";

/**
 * Runs the trials, `jobs` at a time, and keeps the results file up to date after each one.
 * @param planned the run that was asked for
 * @param running where it runs
 */
export async function trialsOf(planned: Planned, running: Running): Promise<Results> {
  const turn = firstTurn(planned, running);
  logUse(planned, running.host);
  const slots = Array.from({ length: planned.options.jobs }, () => takeJobs(turn));
  await allEnded(slots);
  turn.save();
  return resultsOf(planned, running.host, turn.trials);
}

/** Resolves once every one of `slots` has ended, and only then throws what one of them threw: nothing is removed under a builder that is still running. */
async function allEnded(slots: readonly Promise<void>[]): Promise<void> {
  const ended = await Promise.allSettled(slots);
  const failed = ended.find((each) => each.status === "rejected");
  if (failed !== undefined) throw failed.reason;
}

/** Everything the slots of a run share: the jobs of `planned`, and what `running` needs to do them. */
function firstTurn(planned: Planned, running: Running): Turn {
  const { options, plan, cases } = planned;
  const context = contextOf(options, running);
  const trials: Trial[] = [];
  return {
    jobs: jobsOf(cases, plan.trialsPerCase), trials, arms: armsOf(planned, context), ready: preparedCases(cases, context),
    spend: spendOf({ maxUsd: options.isLive ? options.maxUsd : null, tokenCap: running.host.tokenCap, jobs: options.jobs }),
    context, running, isLive: options.isLive,
    save: () => saveResults(running.runFolder, resultsOf(planned, running.host, trials), planned.planText),
  };
}

function contextOf(options: RunOptions, { host, runFolder, record, signals }: Running): RunContext {
  const launch = launcher(record.live.add, signals.cancelled);
  const builder = options.isLive ? liveBuilder(host, pinnedOf(options, host), launch) : fakeBuilder(options.fake, launch);
  return { work: record.work, logs: join(runFolder, "logs"), toolchain: toolchainOf(host.env, [homedir(), host.stateDir]), git, launch, builder, host };
}

const pinnedOf = ({ isLive, model, effort }: RunOptions, host: RunHost): Pinned => ({ model: model ?? (isLive ? host.model : FAKE_MODEL), effort: effort ?? host.effort });

function armsOf({ repo, baseline, candidate }: Planned, { work, host }: RunContext): Turn["arms"] {
  const own = join(repo, "node_modules");
  const modules = existsSync(own) ? own : join(host.toolRoot, "node_modules");
  const armOf = (name: string, revision: Planned["baseline"]): Arm => checkoutArm(git, { repository: repo, revision, folder: join(work, "arms", name), modules });
  return { baseline: armOf("baseline", baseline), candidate: armOf("candidate", candidate) };
}

/** Every trial of the run, `trialsPerCase` of each of `cases` in each arm. The arms take turns to go first, so a slow hour of the host falls on both. */
function jobsOf(cases: readonly CaseInput[], trialsPerCase: number): Job[] {
  return Array.from({ length: trialsPerCase }, (_, at) => at + 1).flatMap((trial) => cases.flatMap(({ key }, at) => {
    const arms = (trial + at) % 2 === 0 ? ARMS.toReversed() : ARMS;
    return arms.map((arm) => ({ case: key, arm, trial }));
  }));
}

/** Each of `cases` made ready the first time a trial of it asks, and once, with what `context` holds. */
function preparedCases(cases: readonly CaseInput[], context: RunContext): PreparedCases {
  const made = new Map<string, Promise<Prepared>>();
  return (key) => {
    const known = made.get(key) ?? prepared(cases.find((each) => each.key === key) as CaseInput, context);
    made.set(key, known);
    return known;
  };
}

async function prepared(input: CaseInput, context: RunContext): Promise<Prepared> {
  try {
    return await prepareCase(input, context);
  } catch (error) {
    return { outcome: "not-started", reason: `preparing the case failed: ${firstLineOf(error)}` };
  }
}

const firstLineOf = (error: unknown): string => (error as Error).message.split("\n", 1)[0];

function logUse({ options, cases, baseline, candidate }: Planned, host: RunHost): void {
  const held = cases.filter(({ split }) => split === "holdout").map(({ key }) => key);
  if (held.length === 0) return;
  logHoldoutUse(host.stateDir, {
    at: new Date(host.now()).toISOString(), hypothesis: options.hypothesis as string, cases: held,
    baseline: baseline.sha ?? baseline.ref, candidate: candidate.sha ?? candidate.ref, mode: options.isLive ? "live" : "simulated",
  });
}

/** One slot of the run: takes the jobs of `turn` until none is left. */
async function takeJobs(turn: Turn): Promise<void> {
  for (let job = turn.jobs.shift(); job !== undefined; job = turn.jobs.shift()) {
    turn.trials.push(await trialOf(job, turn));
    turn.save();
  }
}

const unjudged = (job: Job, outcome: Trial["outcome"], reason: string): Trial =>
  ({ ...job, outcome, reason, taskCommit: null, checks: {}, interventions: null, wallMs: null, tokens: null, costUsd: null });

/** The row of one `job`: run when its arm can be driven and its case made ready, as `turn` has them. */
async function trialOf(job: Job, turn: Turn): Promise<Trial> {
  const arm = turn.arms[job.arm];
  if (arm.checkout === null) return unjudged(job, arm.unusable.outcome, arm.unusable.reason);
  const ready = await turn.ready(job.case);
  if ("reason" in ready) return unjudged(job, ready.outcome, ready.reason);
  return limitedTrial(job, turn, { ready, arm });
}

/** Runs the `job`, whose case is `ready` and whose `arm` can be driven, unless a limit or the kill switch of `turn` says no. A trial cut off by a cancel says nothing of its arm. */
async function limitedTrial(job: Job, turn: Turn, { ready, arm }: Runnable): Promise<Trial> {
  const halt = stopped(turn);
  if (halt !== null) return unjudged(job, "not-started", halt);
  const allotted = turn.spend.allot();
  if ("stop" in allotted) return unjudged(job, "not-started", allotted.stop);
  const trial = await attempted(job, { ready, arm, armName: job.arm, trial: job.trial, maxUsd: allotted.maxUsd }, turn.context);
  turn.spend.settle(allotted.maxUsd, trial);
  return turn.running.signals.cancelled.aborted ? unjudged(job, "not-started", "the run was cancelled") : trial;
}

async function attempted(job: Job, ask: Parameters<typeof runTrial>[0], context: RunContext): Promise<Trial> {
  try {
    return await runTrial(ask, context);
  } catch (error) {
    return unjudged(job, "not-started", `the trial could not be run: ${firstLineOf(error)}`);
  }
}

/** Why no new trial may start on what is `running`, or null. For a live run (`isLive`) the kill switch is read again before each one. */
function stopped({ running, isLive }: Turn): string | null {
  if (running.signals.cancelled.aborted) return "the run was cancelled";
  return isLive && !running.host.isLiveOn() ? "tickets.evalLive was turned off" : null;
}

function resultsOf({ options, plan, cases, baseline, candidate }: Planned, host: RunHost, trials: readonly Trial[]): Results {
  return {
    version: 1, mode: options.isLive ? "live" : "simulated", planSha: planHash(plan), baseline, candidate, ...pinnedOf(options, host),
    cases: cases.map(({ key }) => key), trials, holdoutUses: holdoutUses(host.stateDir), ...scoringOf(cases),
  };
}

/** How the calibrated cases of `cases` are scored, when any is. */
function scoringOf(cases: readonly CaseInput[]): Pick<Results, "scoring"> {
  const scorings = cases.flatMap(({ scoring }) => scoring ?? []);
  if (scorings.length === 0) return {};
  const scorable = scorings.filter(({ reason }) => reason === null).length;
  return { scoring: { calibrated: scorings.length, scorable, setAside: scorings.reduce((sum, { setAside }) => sum + setAside.length, 0) } };
}

/** Keeps `results` and the plan's `planText` in `runFolder`, so a run that ends early leaves what it has. */
function saveResults(runFolder: string, results: Results, planText: string): void {
  writeFileSync(join(runFolder, "plan.json"), planText);
  const path = join(runFolder, "results.json");
  writeFileSync(`${path}.new`, `${JSON.stringify(results, null, 2)}\n`);
  renameSync(`${path}.new`, path);
}
