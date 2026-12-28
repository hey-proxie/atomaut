/**
 * The board the CI sweep's tests run over (A11-261): NBF-1 in the clone `nbl-ui-netbox`, whose `origin` names a11ign/nbl-ui-netbox, on the branch `nbf-1`, over a fake code host and a fake herdr, with a clock the test moves.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { present } from "../../lib/present.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import { branchCiKey } from "../../plugins/fakes/checks/code-host-ci.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { herdrName } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { BRIEF_FILE } from "../worker-files/worker-files.ts";
import type { BoardOptions, Clock, Prompting, Tick, World } from "./watch.types.ts";

export const KEY = "NBF-1";
export const REPOSITORY = "a11ign/nbl-ui-netbox";
export const BRANCH = "nbf-1";
export const MINUTE = 60_000;
export const T0 = Date.UTC(2026, 9, 25, 10, 0, 0);

const DEFAULTS: BoardOptions = { budget: 10, runs: [], readsBranches: true, finished: false, others: 0 };

/** Wait for what `watchFeedback` and a tick started. */
const flush = () => poolWorkSettled();

/** A job on `labels` that ran for `minutes` whole minutes; {@link run} says when it started. */
export const job = (labels: string[], minutes: number) => ({ labels, startedAt: "2026-10-25T10:00:05Z", completedAt: new Date(Date.parse("2026-10-25T10:00:05Z") + minutes * MINUTE).toISOString() });

/** NBF-1 started and running in `w1`, as `given` says. `sweep` is one `watchFeedback` and what it started; `tick` is one pass of the board; `push` lists a run created a minute from now; `resumed` starts a held run again. */
export async function board(given: Partial<BoardOptions> = {}) {
  const options = { ...DEFAULTS, ...given };
  const world = worldOf(options);
  const pool = await startedPool(world, options);
  if (options.finished) finish(world);
  const { made, fake, prompting, clock } = world;
  return { ...made, fake, pool, prompting, worktreesMade: () => worktreesMade(world), clock: clock.now, ...seenBy(world), ...drivenBy(world, pool) };
}

/** The fakes of a board queued with what `options` names (its `budget`, the branch's `runs` and the `others` beside NBF-1), not yet started. */
function worldOf({ budget, runs, others }: BoardOptions): World {
  const clock = clockFrom(T0 + MINUTE);
  const keys = [KEY, ...Array.from({ length: others }, (_, n) => `NBF-${n + 2}`)];
  const made = poolFixture({ keys, now: clock.now, tickets: { ciBudgetMinutes: budget }, max: 10 });
  const fake = createFakeCodeHost();
  fake.branchCi.runs.set(branchCiKey(REPOSITORY, BRANCH), runs);
  return { made, fake, clock, prompting: { refusal: null } };
}

/** A clock that reads `start` until it is moved on. */
function clockFrom(start: number): Clock {
  let time = start;
  return { now: () => time, advance: (ms) => { time += ms; } };
}

/** The pool over `world`, as `options` asks, with NBF-1 started, running and in its worktree. */
async function startedPool(world: World, options: BoardOptions) {
  const pool = world.made.restart(dependenciesOf(world, options));
  await pool.tick();
  world.made.status.set(herdrName(KEY), "working");
  await pool.tick();
  worktreesMade(world);
  return pool;
}

/**
 * The pool's seams over the world of `made`, `fake` and `prompting`: a code host without `readBranchCi` unless `readsBranches`, the `hostFile` given, and a prompt sent to `promptAsync` through the async seam when there is one. Everything else herdr
 * is asked is the fixture's.
 */
function dependenciesOf({ made, fake, prompting }: World, { readsBranches, promptAsync, hostFile }: BoardOptions): Partial<PoolDependencies> {
  const codeHost: CodeHost = readsBranches ? fake : withoutKeys(fake, "readBranchCi");
  const herdrAsync: PoolDependencies["herdrAsync"] = async (arguments_) => (promptAsync !== undefined && arguments_.includes("prompt") ? promptAsync(arguments_) : made.herdr.run(arguments_));
  return { codeHost, herdr: herdrRefusing(made, prompting), ...(hostFile !== undefined && { hostFile }), ...(promptAsync !== undefined && { herdrAsync }), git: async () => `https://github.com/${REPOSITORY}.git\n` };
}

/** The herdr of `made`, answering `args`, but refusing a prompt while `prompting` holds a refusal. */
const herdrRefusing = (made: World["made"], prompting: Prompting) => (arguments_: string[]): string => {
  const isRefused = prompting.refusal !== null && arguments_.includes("agent") && arguments_.includes("prompt");
  if (isRefused) throw Object.assign(new Error("herdr exited 1"), { stdout: JSON.stringify({ error: { message: prompting.refusal } }) });
  return made.herdr.run(arguments_);
};

/** The worker on the pool of `made` makes its worktree, as a started or resumed worker does, which records the repository it works in. */
function worktreesMade({ made }: World): void {
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, repos: ["nbl-ui-netbox"] })) });
}

/** End the run on the pool of `made` with a pull request open on `fake`, at the time of `clock`. */
function finish({ made, fake, clock }: World): void {
  const url = `https://github.com/${REPOSITORY}/pull/1`;
  fake.seedPull(REPOSITORY, 1);
  const outcome = { kind: "ready-pr" as const, prs: [{ repo: "nbl-ui-netbox", url }] };
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, phase: "finished" as const, finishedAt: clock.now(), workspace: undefined, pane: undefined, outcome })) });
}

/** What a test reads of what the board did on the pool of `made`. */
function seenBy({ made }: World) {
  const asked = (noun: string, verb: string) => () => made.herdr.calls.filter((arguments_) => arguments_.includes(noun) && arguments_.includes(verb));
  const record = () => made.store.get().ciSpend?.[KEY];
  const brief = () => readFileSync(join(ticketDirectory(made.settings, KEY), BRIEF_FILE), "utf8");
  return { prompts: asked("agent", "prompt"), closes: asked("workspace", "close"), starts: asked("agent", "start"), record, brief };
}

/** What a test does to the board `pool` over `world`: it sweeps, ticks and moves the clock. */
function drivenBy(world: World, pool: Awaited<ReturnType<typeof startedPool>>) {
  const sweep = async () => { await pool.watchFeedback(); await flush(); };
  const tick = async () => { world.clock.advance(MINUTE); await pool.tick(); await flush(); };
  return { sweep, tick, advance: world.clock.advance, ...branchOf(world), resumed: () => resume(world, tick), merged: () => merge(world) };
}

/** Record the pull request NBF-1's run finished with as merged, in the pool of `made`, as the board reads it. */
function merge({ made }: World): void {
  const url = `https://github.com/${REPOSITORY}/pull/1`;
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, pullStates: { ...entry.pullStates, [url]: "merged" as const } })) });
}

/** The runs a test lists for the branch on `fake`, newest first, a pushed one created by `clock`. */
function branchOf({ fake, clock }: World) {
  const key = branchCiKey(REPOSITORY, BRANCH);
  const listRuns = (...more: BranchCiRun[]) => fake.branchCi.runs.set(key, [...more, ...(fake.branchCi.runs.get(key) ?? [])]);
  const push = (id: number, jobs: BranchCiRun["jobs"]) => {
    clock.advance(MINUTE);
    const createdAt = new Date(clock.now()).toISOString();
    listRuns(run(id, jobs, { createdAt }));
  };
  return { listRuns, push };
}

/** A completed run `id` with `jobs`, each started as the run is created, `over` changing it. It is created after `board`'s first sweep reads the history, so it is new CI to that sweep and may hold (HEY-122). */
export function run(id: number, jobs: BranchCiRun["jobs"], over: Partial<BranchCiRun> = {}): BranchCiRun {
  const createdAt = over.createdAt ?? new Date(T0 + 2 * MINUTE).toISOString();
  return { id, headSha: `head-${id}`, createdAt, status: "completed", jobs: jobs.map((each) => startedAt(each, createdAt)), ...over };
}

/** `of` as started at `at` (a time as GitHub writes it), running as long as before. */
export function startedAt(of: BranchCiRun["jobs"][number], at: string) {
  return { ...of, startedAt: at, completedAt: new Date(Date.parse(at) + Date.parse(present(of.completedAt, "the completion time of the CI job")) - Date.parse(present(of.startedAt, "the start time of the CI job"))).toISOString() };
}

/** The board of `world` starts the held run again, two passes of `tick` on, and its worker is working. */
async function resume(world: World, tick: Tick): Promise<void> {
  await tick();
  await tick();
  world.made.status.set(herdrName(KEY), "working");
  await tick();
  worktreesMade(world);
}
