/**
 * The board the CI sweep's tests run over (A11-261): NBF-1 in the clone `nbl-ui-netbox`, whose `origin` names a11ign/nbl-ui-netbox, on the branch `nbf-1`, over a fake code host and a fake herdr, with a clock the test moves.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { branchCiKey } from "../../plugins/fakes/code-host-ci.ts";
import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { PoolDeps } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { herdrName } from "../pool/pool.ts";
import { ticketDir } from "../ticket-source/ticket-paths.ts";
import { BRIEF_FILE } from "../worker-files/worker-files.ts";
import { withoutKeys } from "../../lib/without-keys.ts";

export const KEY = "NBF-1";
export const REPOSITORY = "a11ign/nbl-ui-netbox";
export const BRANCH = "nbf-1";
export const MINUTE = 60_000;
export const T0 = Date.UTC(2026, 9, 25, 10, 0, 0);

/**
 * What a test asks of the board: the `budget` in weighted minutes, the `runs` the code host holds for the branch, a code host without `readBranchCi` (`readsBranches: false`, as a plugin of contract 1.21 is), a run already `finished`, `others`
 * queued beside NBF-1, the async seam prompts go through (`promptAsync`) and the `hostFile` the sweep reads.
 */
type BoardOptions = Readonly<{ budget: number; runs: BranchCiRun[]; readsBranches: boolean; finished: boolean; others: number; promptAsync?: (args: string[]) => Promise<string>; hostFile?: string }>;

const DEFAULTS: BoardOptions = { budget: 10, runs: [], readsBranches: true, finished: false, others: 0 };

/** The clock a test moves, from a minute past `T0`. */
type Clock = Readonly<{ now: () => number; advance: (ms: number) => void }>;

/** What herdr refuses every prompt to a pane with, or null when it takes them. */
type Prompting = { refusal: string | null };

/** The fake pool, the fake code host and what a test moves on them. */
type World = Readonly<{ made: ReturnType<typeof poolFixture>; fake: ReturnType<typeof createFakeCodeHost>; clock: Clock; prompting: Prompting }>;

/** Wait for what `watchFeedback` and a tick started. */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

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
  const pool = world.made.restart(depsOf(world, options));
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
function depsOf({ made, fake, prompting }: World, { readsBranches, promptAsync, hostFile }: BoardOptions): Partial<PoolDeps> {
  const codeHost: CodeHost = readsBranches ? fake : withoutKeys(fake, "readBranchCi");
  const herdrAsync: PoolDeps["herdrAsync"] = async (args) => (promptAsync !== undefined && args.includes("prompt") ? promptAsync(args) : made.herdr.run(args));
  return { codeHost, herdr: herdrRefusing(made, prompting), ...(hostFile === undefined ? {} : { hostFile }), ...(promptAsync === undefined ? {} : { herdrAsync }), git: async () => `https://github.com/${REPOSITORY}.git\n` };
}

/** The herdr of `made`, answering `args`, but refusing a prompt while `prompting` holds a refusal. */
const herdrRefusing = (made: World["made"], prompting: Prompting) => (args: string[]): string => {
  const refused = prompting.refusal !== null && args.includes("agent") && args.includes("prompt");
  if (refused) throw Object.assign(new Error("herdr exited 1"), { stdout: JSON.stringify({ error: { message: prompting.refusal } }) });
  return made.herdr.run(args);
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
  const asked = (noun: string, verb: string) => () => made.herdr.calls.filter((args) => args.includes(noun) && args.includes(verb));
  const record = () => made.store.get().ciSpend?.[KEY];
  const brief = () => readFileSync(join(ticketDir(made.settings, KEY), BRIEF_FILE), "utf8");
  return { prompts: asked("agent", "prompt"), closes: asked("workspace", "close"), starts: asked("agent", "start"), record, brief };
}

/** What a test does to the board `pool` over `world`: it sweeps, ticks and moves the clock. */
function drivenBy(world: World, pool: Awaited<ReturnType<typeof startedPool>>) {
  const sweep = async () => { await pool.watchFeedback(); await flush(); await flush(); };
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
  const listRuns = (...more: BranchCiRun[]) => fake.branchCi.runs.set(branchCiKey(REPOSITORY, BRANCH), [...more, ...(fake.branchCi.runs.get(branchCiKey(REPOSITORY, BRANCH)) ?? [])]);
  const push = (id: number, jobs: BranchCiRun["jobs"]) => {
    clock.advance(MINUTE);
    listRuns(run(id, jobs, { createdAt: new Date(clock.now()).toISOString() }));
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
  return { ...of, startedAt: at, completedAt: new Date(Date.parse(at) + Date.parse(of.completedAt!) - Date.parse(of.startedAt!)).toISOString() };
}

/** The board of `world` starts the held run again, two passes of `tick` on, and its worker is working. */
async function resume(world: World, tick: () => Promise<void>): Promise<void> {
  await tick();
  await tick();
  world.made.status.set(herdrName(KEY), "working");
  await tick();
  worktreesMade(world);
}
