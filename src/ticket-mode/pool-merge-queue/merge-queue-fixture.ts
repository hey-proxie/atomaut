/**
 * The pool-merge-queue tests share: the code host, the pool, a finished run that holds pull request 18, and what a queue removal looks like on it.
 */
import assert from "node:assert/strict";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PullFeedback, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { QueueFailure } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import { createFakeCodeHost, queueFailureKey } from "../../plugins/fakes/code-host.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import { flakesView } from "../pull-reading/flakes.ts";
import type { Flake } from "../pull-reading/flakes.types.ts";
import type { Entry, Outcome } from "../queue/queue-entries-and-outcomes.ts";
import type { Act, FakeHost, FinishedRunOptions, WatchablePool, WorldOptions } from "./merge-queue-fixture.types.ts";

export const REPO = "a11ign/announcement-emulator";
export const URL = `https://github.com/${REPO}/pull/18`;
export const HEAD = "c3f2b457e09fb02e0e46763028d538694c498674";
export const PUSHED = "d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3";
export const GROUPS = ["3a79176dacf2b6c34571d8c490daf1cb946dee88", "a2aa4d8cc7e64b33c6946186251f6c881f8bced8", "79fda13836b308534d7d3672e7cc859d75bad1f3"];
export const RUN = 40_192_667_644;
export const RUN_URL = `https://github.com/${REPO}/actions/runs/${RUN}`;
export const MIDDLEWARE = `${RUN_URL}/job/121166812239`;
export const GATE = `${RUN_URL}/job/121166918201`;
export const STEP = "The Dependabot config is what the toolchain generates";

export const stamped = (lines: string[]) => lines.map((line) => `2026-10-25T12:20:40.8590310Z ${line}`).join("\n");
/** The tail of the `middleware` job's log: the check that came to the base with A11-253 and fails only on the merged result. */
export const DRIFT = stamped(["##[group]Run pnpm exec dependabot-config --check --root ..", "dependabot-config: FAIL .github/dependabot.yml drifted from the template (- committed, + generated):",
  '+       - dependency-name: "@a11ign/announcement-emulator"', "dependabot-config: run `dependabot-config --write --root ..` (`pnpm exec dependabot-config --write` in the repository) and commit .github/dependabot.yml", "##[error]Process completed with exit code 1."]);
/** The tail of the install step's log of the `merge_group` run that removed a11ign/agent-org#1939 on 2026-10-26 (A11-295): a version published minutes before, which the registry the runner saw did not list yet. */
export const ETARGET = stamped(["##[group]Run npm install", "npm error code ETARGET", "npm error notarget No matching version found for @typescript-eslint/types@8.72.1.", "npm error notarget In most cases you or one of your dependencies are requesting",
  "npm error notarget a package version that doesn't exist.", "npm error A complete log of this run can be found in: /home/runner/.npm/_logs/2026-10-26T17_12_03_117Z-debug-0.log", "##[error]Process completed with exit code 1."]);
export const RUNNER_LOST = stamped(["Run npm test", "##[error]The hosted runner lost communication with the server.", "##[error]Process completed with exit code 143."]);

export const removal = (n: 0 | 1 | 2, over: Partial<QueueRemoval> = {}): QueueRemoval =>
  ({ at: Date.parse(["2026-10-25T11:59:08Z", "2026-10-25T12:19:35Z", "2026-10-25T12:21:15Z"][n]), reason: "failed_checks", actor: "github-merge-queue", groupCommit: GROUPS[n], ...over });
export const failure = (jobs: QueueFailure["jobs"] = [{ name: "middleware", step: STEP, detailsUrl: MIDDLEWARE }, { name: "gate", step: "Every job ran, and ran clean", detailsUrl: GATE }]): QueueFailure => ({ runId: RUN, runUrl: RUN_URL, jobs });

/**
 * The pull request's feedback at `head`, its checks green, with what the queue did.
 * @param queue what the merge queue did to the pull request, or undefined when the host reads no timeline
 * @param over the fields of the feedback that differ from a green pull request at its head
 */
export const feedback = (queue: PullFeedback["queue"], over: Partial<PullFeedback> = {}): PullFeedback => ({
  state: "open", feedbackAt: null, authors: [], failing: [], failures: [], failedAt: null, conflicting: false, mergeable: true, head: HEAD, approvedAtHead: true, base: "main",
  files: ["emu/a.py"], filesComplete: true, ...(queue !== undefined && { queue }), ...over,
});
export const removedFrom = (...removals: QueueRemoval[]) => ({ queued: false, removals });
export const entryWith = (queueHeads?: Record<string, QueueHead>): Entry => ({ ticket: { key: "A11-232" }, phase: "finished", outcome: { kind: "reviewed", prs: [{ repo: "announcement-emulator", url: URL }] }, ...(queueHeads !== undefined && { queueHeads }) }) as unknown as Entry;

export const asked = (host: ReturnType<typeof createFakeCodeHost>, operation: string) => host.calls.filter((call) => call.startsWith(operation));

export const NOW = 1_000_000;
export const PR = { repo: "announcement-emulator", url: URL };

/** Let the tick that a round `watchFeedback` queues wakes, which it does not wait for, finish: left running it writes the run's state folder after the test removed it. */
export const settled = () => poolWorkSettled();
/**
 * Watch the run's pull requests once, and wait for the tick that wakes.
 * @param pool the pool whose pull requests are watched
 * @param pool.watchFeedback the pool's watch of its pull requests
 */
export const watching = async (pool: WatchablePool) => {
  await pool.watchFeedback();
  await settled();
};
export const seedQueue = (removals: QueueRemoval[], head = HEAD) => (host: FakeHost) => { Object.assign(present(host.pullAt(URL), "the pull request at the url"), { head, queue: removedFrom(...removals) }); };
export const readyPr = { kind: "ready-pr", prs: [PR] } as Outcome;
export const needsHuman = { kind: "needs-human", reason: "which colour?" } as Outcome;
/** What a run that asked a question after a round holds: the pull request it answered, as its `review`. */
export const afterRound: Partial<Entry> = { review: [PR] };

export const ARMED = { repo: REPO, number: 18 };
export const lost = (step: string | null = STEP) => failure([{ name: "middleware", step, detailsUrl: MIDDLEWARE }]);

/**
 * Watch the run's pull requests once and return what the board logged for it.
 * @param run the finished run whose pull requests are watched
 */
export async function watchedWithLog(run: ReturnType<typeof finishedRun>): Promise<string> {
  const log = await logged(async () => { await run.pool.watchFeedback(); });
  await settled();
  return log;
}

/** Run `act` and return what the board wrote to its log meanwhile. */
async function logged(act: Act): Promise<string> {
  const lines: string[] = [];
  const write = redirectStderr(lines);
  await actThenRestore(act, write);
  return lines.join("");
}

function redirectStderr(lines: string[]): typeof process.stderr.write {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  return write;
}

async function actThenRestore(act: Act, write: typeof process.stderr.write): Promise<void> {
  try {
    await act();
  } finally {
    process.stderr.write = write;
  }
}

/**
 * A finished run NBF-1 holding pull request 18, over a pool on the fake code host: `outcome` is how its run ended, and `over` what the entry also holds.
 * @param options the run's outcome, the fields the entry holds beyond the finished run, the seed of the fake code host, and the test's switches
 * @param options.outcome how the run ended
 * @param options.over the fields the entry holds beyond the finished run
 * @param options.seed seeds the fake code host before the pool starts
 * @param options.readsRuns whether the host can read a run's conclusion
 * @param options.tickets the fake tracker's ticket settings, added to the defaults
 */
export function finishedRun({ outcome, over = {}, seed = () => undefined, readsRuns = false, tickets = {} }: FinishedRunOptions) {
  const clock = { at: NOW };
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { drafts: false, ...tickets }, now: () => clock.at });
  const host = createFakeCodeHost("worker-bot");
  seedFinishedRun(host);
  seed(host);
  const queue = fixture.store.get();
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: NOW / 2, outcome, ...over }] });
  return { fixture, host, clock, pool: fixture.restart({ codeHost: readsRuns ? host : { ...host, readCiRun: undefined } }), entry: () => fixture.store.get().entries[0] };
}
function seedFinishedRun(host: FakeHost): void {
  host.seedDefaultBranch(REPO, [], { passing: [] });
  host.seedPull(REPO, 18, { head: HEAD, feedback: { approvedAtHead: true } });
  host.checksAndClaims.logs.set(MIDDLEWARE, DRIFT);
  host.checksAndClaims.logs.set(GATE, stamped(["a job reported 'failure', not success"]));
  for (const group of GROUPS) host.queues.failures.set(queueFailureKey(URL, group), failure());
}

export const noRound = (run: ReturnType<typeof finishedRun>) => assert.deepEqual([run.entry().phase, run.entry().rounds, run.entry().feedback], ["finished", undefined, undefined], "no round is started");

/**
 * A code host that holds the failing run behind the removals (by merge group) and the logs of its jobs, with the pool context `answerQueue` is asked over. Unless `readsRuns` says it can, the host cannot read a run's conclusion, so a first removal is
 * answered with a round.
 * @param over the host's answers: the failing runs by merge group, the logs of the jobs, and whether it can read a run's conclusion
 * @param over.runs the failing run of each merge group, or null for none
 * @param over.logs the log text of each job, by its address
 * @param over.readsRuns whether the host can read a run's conclusion
 */
export function world(over: WorldOptions = {}) {
  const host = greenMainHost();
  const clock = { at: 1_000_000 };
  const recorded: Flake[] = [];
  const flakes = { record: (found: readonly Flake[]) => void recorded.push(...found), view: () => flakesView(recorded, clock.at) };
  host.seedPull(REPO, 18, { head: HEAD });
  const runs = over.runs ?? [failure(), failure(), failure()];
  for (const [n, run] of runs.entries()) setRun(host, n, run);
  const logs = over.logs ?? { [MIDDLEWARE]: DRIFT, [GATE]: stamped(["a job reported 'failure', not success"]) };
  for (const [url, text] of Object.entries(logs)) host.checksAndClaims.logs.set(url, text);
  return { host, clock, recorded, ctx: { codeHost: over.readsRuns === true ? host : { ...host, readCiRun: undefined }, now: () => clock.at, flakes, ownLogin: { value: null }, settings: { stateDir: temporaryDirectory("merge-queue-world-") } } as unknown as PoolContext };
}

/** A fake code host whose default branch is read, with no check red on it. */
function greenMainHost(): FakeHost {
  const host = createFakeCodeHost();
  host.seedDefaultBranch(REPO, [], { passing: [] });
  return host;
}

function setRun(host: FakeHost, n: number, run: QueueFailure | null): void {
  if (run !== null) host.queues.failures.set(queueFailureKey(URL, GROUPS[n]), run);
}
