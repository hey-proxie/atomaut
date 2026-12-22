/**
 * Split out of `src/ticket-mode/pool-merge-queue.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: ARMED, DRIFT, ETARGET, FAILING_TEST_LINE, FLAKY_TEST, GATE, GROUPS, HEAD, MIDDLEWARE, MINUTE, NOW, PR, PUSHED, REPO, RETRYING, RUN, RUNNER_LOST, RUN_KEY, RUN_URL, STEP, UI_TEST, URL, afterFirstRemoval, afterItsRound, afterRound, asked, entryWith, failure, feedback, finishedRun, flaky, logged, lost, needsHuman, noRound, readyPr, removal, removedFrom, rerunOf, seedQueue, settled, stamped, watchedWithLog, watching, world.
 */
// @ts-check

import assert from "node:assert/strict";
import { createFakeCodeHost, queueFailureKey } from "../plugins/fakes/code-host.ts";
import type {
  CiRun, PullFeedback, QueueFailure, QueueRemoval,
} from "../plugins/contracts/code-host.ts";
import { type Flake, flakesView } from "./flakes.ts";
import type { QueueHead } from "./board-view/queue-head.ts";
import { poolFixture } from "./pool-fixture.ts";
import { answerQueue } from "./pool-merge-queue.ts";
import type { PoolContext } from "./pool-context.ts";
import type { Entry, Outcome } from "./queue/queue-entries-and-outcomes.ts";

export const REPO = "a11ign/announcement-emulator";

export const URL = `https://github.com/${REPO}/pull/18`;

export const HEAD = "c3f2b457e09fb02e0e46763028d538694c498674";

export const PUSHED = "d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3";

export const GROUPS = ["3a79176dacf2b6c34571d8c490daf1cb946dee88", "a2aa4d8cc7e64b33c6946186251f6c881f8bced8", "79fda13836b308534d7d3672e7cc859d75bad1f3"];

export const RUN = 40192667644;

export const RUN_URL = `https://github.com/${REPO}/actions/runs/${RUN}`;

export const MIDDLEWARE = `${RUN_URL}/job/121166812239`;

export const GATE = `${RUN_URL}/job/121166918201`;

export const STEP = "The Dependabot config is what the toolchain generates";

export const stamped = (lines: string[]) => lines.map((line) => `2026-10-25T12:20:40.8590310Z ${line}`).join("\n");

export /** The tail of the `middleware` job's log: the check that came to the base with A11-253 and fails only on the merged result. */
const DRIFT = stamped(["##[group]Run pnpm exec dependabot-config --check --root ..", "dependabot-config: FAIL .github/dependabot.yml drifted from the template (- committed, + generated):",
  '+       - dependency-name: "@a11ign/announcement-emulator"', "dependabot-config: run `dependabot-config --write --root ..` (`pnpm exec dependabot-config --write` in the repository) and commit .github/dependabot.yml", "##[error]Process completed with exit code 1."]);

export /** The tail of the install step's log of the `merge_group` run that removed a11ign/agent-org#1939 on 2026-10-26 (A11-295): a version published minutes before, which the registry the runner saw did not list yet. */
const ETARGET = stamped(["##[group]Run npm install", "npm error code ETARGET", "npm error notarget No matching version found for @typescript-eslint/types@8.72.1.", "npm error notarget In most cases you or one of your dependencies are requesting",
  "npm error notarget a package version that doesn't exist.", "npm error A complete log of this run can be found in: /home/runner/.npm/_logs/2026-10-26T17_12_03_117Z-debug-0.log", "##[error]Process completed with exit code 1."]);

export const RUNNER_LOST = stamped(["Run npm test", "##[error]The hosted runner lost communication with the server.", "##[error]Process completed with exit code 143."]);

export const removal = (n: 0 | 1 | 2, over: Partial<QueueRemoval> = {}): QueueRemoval =>
  ({ at: Date.parse(["2026-10-25T11:59:08Z", "2026-10-25T12:19:35Z", "2026-10-25T12:21:15Z"][n]), reason: "failed_checks", actor: "github-merge-queue", groupCommit: GROUPS[n], ...over });

export const failure = (jobs: QueueFailure["jobs"] = [{ name: "middleware", step: STEP, detailsUrl: MIDDLEWARE }, { name: "gate", step: "Every job ran, and ran clean", detailsUrl: GATE }]): QueueFailure => ({ runId: RUN, runUrl: RUN_URL, jobs });

export /** The pull request's feedback at `head`, its checks green, with what the queue did. */
const feedback = (queue: PullFeedback["queue"], over: Partial<PullFeedback> = {}): PullFeedback => ({
  state: "open", feedbackAt: null, authors: [], failing: [], failures: [], failedAt: null, conflicting: false, mergeable: true, head: HEAD, approvedAtHead: true, base: "main",
  files: ["emu/a.py"], filesComplete: true, ...(queue === undefined ? {} : { queue }), ...over,
});

export const removedFrom = (...removals: QueueRemoval[]) => ({ queued: false, removals });

export const entryWith = (queueHeads?: Record<string, QueueHead>): Entry => ({ ticket: { key: "A11-232" }, phase: "finished", outcome: { kind: "reviewed", prs: [{ repo: "announcement-emulator", url: URL }] }, ...(queueHeads === undefined ? {} : { queueHeads }) }) as unknown as Entry;

export const asked = (host: ReturnType<typeof createFakeCodeHost>, operation: string) => host.calls.filter((call) => call.startsWith(operation));

export const NOW = 1_000_000;

export const PR = { repo: "announcement-emulator", url: URL };

export /** Let the tick that a round `watchFeedback` queues wakes, which it does not wait for, finish: left running it writes the run's state folder after the test removed it. */
const settled = async () => { for (let i = 0; i < 50; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

export /** Watch the run's pull requests once, and wait for the tick that wakes. */
const watching = async (pool: { watchFeedback: () => void }) => { await pool.watchFeedback(); await settled(); };

export const seedQueue = (removals: QueueRemoval[], head = HEAD) => (host: ReturnType<typeof createFakeCodeHost>) => { Object.assign(host.pullAt(URL)!, { head, queue: removedFrom(...removals) }); };

export const readyPr = { kind: "ready-pr", prs: [PR] } as Outcome;

export const needsHuman = { kind: "needs-human", reason: "which colour?" } as Outcome;

export /** What a run that asked a question after a round holds: the pull request it answered, as its `review`. */
const afterRound: Partial<Entry> = { review: [PR] };

export const ARMED = { repo: REPO, number: 18 };

export const lost = (step: string | null = STEP) => failure([{ name: "middleware", step, detailsUrl: MIDDLEWARE }]);

export /** Watch the run's pull requests once and return what the board logged for it. */
async function watchedWithLog(run: ReturnType<typeof finishedRun>): Promise<string> {
  const log = await logged(async () => { await run.pool.watchFeedback(); });
  await settled();
  return log;
}

export /** Run `act` and return what the board wrote to its log meanwhile. */
async function logged(act: () => Promise<void>): Promise<string> {
  const lines: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => { lines.push(String(chunk)); return true; }) as typeof process.stderr.write;
  try { await act(); } finally { process.stderr.write = write; }
  return lines.join("");
}

export /** A finished run NBF-1 holding pull request 18, over a pool on the fake code host: `ended` is how its run ended, and `over` what the entry also holds. */
function finishedRun(outcome: Outcome, over: Partial<Entry> = {}, seed: (host: ReturnType<typeof createFakeCodeHost>) => void = () => undefined, { readsRuns = false, tickets = {} }: { readsRuns?: boolean; tickets?: Record<string, unknown> } = {}) {
  const clock = { at: NOW };
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { drafts: false, ...tickets }, now: () => clock.at });
  const host = createFakeCodeHost("worker-bot");
  host.seedPull(REPO, 18, { head: HEAD, feedback: { approvedAtHead: true } });
  host.checksAndClaims.logs.set(MIDDLEWARE, DRIFT);
  host.checksAndClaims.logs.set(GATE, stamped(["a job reported 'failure', not success"]));
  GROUPS.forEach((group) => host.queues.failures.set(queueFailureKey(URL, group), failure()));
  seed(host);
  const queue = fixture.store.get();
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: NOW / 2, outcome, ...over }] });
  return { fixture, host, clock, pool: fixture.restart({ codeHost: readsRuns ? host : { ...host, readCiRun: undefined } }), entry: () => fixture.store.get().entries[0] };
}

export const noRound = (run: ReturnType<typeof finishedRun>) => assert.deepEqual([run.entry().phase, run.entry().rounds, run.entry().feedback], ["finished", undefined, undefined], "no round is started");

export /** The state of a run whose round for the removal has ended: finished again, the record of the round carried through it, the head the same. */
const afterItsRound = (over: Partial<QueueHead> = {}): Record<string, QueueHead> => ({ [URL]: { head: HEAD, step: "round", removals: 1, jobs: ["middleware"], roundStarted: true, ...over } });

export const FLAKY_TEST = "src/pages-return.test.tsx > a ticket request's Stop waits for the instance's own answer";

export /** The tail of the `middleware` job's log with the test that failed, as the runner prints it. */
const UI_TEST = stamped(["##[group]Run pnpm --dir ui test", `FAIL  ${FLAKY_TEST}`, "AssertionError: expected the Stop button to be disabled", "##[error]Process completed with exit code 1."]);

export /** The line a round quotes the failing test on. */
const FAILING_TEST_LINE = new RegExp(`^The failing test in middleware: ${FLAKY_TEST.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m");

export const RETRYING = "ejected from the merge queue: middleware, retrying";

export const RUN_KEY = `${REPO}#${RUN}`;

export const rerunOf = (status: CiRun["status"], conclusion: string | null): CiRun => ({ status, conclusion, url: RUN_URL, name: "ci", jobs: null });

export const flaky = (over: { runs?: (QueueFailure | null)[] } = {}) => world({ readsRuns: true, logs: { [MIDDLEWARE]: UI_TEST, [GATE]: stamped(["a job reported 'failure', not success"]) }, ...over });

export /**
 * A code host that holds the failing run behind the removals (by merge group) and the logs of its jobs, with the pool context `answerQueue` is asked over. A11-371: the host answers as one that cannot read a run's conclusion unless `readsRuns` says it can, so a first removal is
 * answered with a round, as before the board reran a merge group's jobs; the tests of that rerun (the end of this file) ask for it. `clock` is the context's time, and `recorded` the flakes written.
 */
function world(over: { runs?: (QueueFailure | null)[]; logs?: Record<string, string>; readsRuns?: boolean } = {}) {
  const host = createFakeCodeHost();
  const clock = { at: 1_000_000 };
  const recorded: Flake[] = [];
  const flakes = { record: (found: readonly Flake[]) => void recorded.push(...found), view: () => flakesView(recorded, clock.at) };
  host.seedPull(REPO, 18, { head: HEAD });
  (over.runs ?? [failure(), failure(), failure()]).forEach((run, n) => { if (run !== null) host.queues.failures.set(queueFailureKey(URL, GROUPS[n]), run); });
  for (const [url, text] of Object.entries(over.logs ?? { [MIDDLEWARE]: DRIFT, [GATE]: stamped(["a job reported 'failure', not success"]) })) host.checksAndClaims.logs.set(url, text);
  const codeHost = over.readsRuns === true ? host : { ...host, readCiRun: undefined };
  return { host, clock, recorded, ctx: { codeHost, now: () => clock.at, flakes } as unknown as PoolContext };
}

export const MINUTE = 60_000;

export /** A flaky-test world, and the answer to the first removal in it: the record that says the failed jobs were rerun. */
async function afterFirstRemoval() {
  const world = flaky();
  const read = feedback(removedFrom(removal(0)));
  return { ...world, read, first: await answerQueue(world.ctx, entryWith(), [{ url: URL, read }]) };
}
