// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the code host, the reviewer and the clock are injected fakes; nothing is spawned
/** A board whose runs have ended with their pull requests open, for the tests of the feedback a hint reads (HEY-287). */
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { readsSettled, wokenPassFinished } from "../pool-settle/pool-settled-fixture.ts";
import type { Entry, Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { loadReviewerGate, reviewerLogin } from "../reviewer-port/reviewer-port.ts";
import { settled, T0 } from "./fixture.ts";

export { T0 };
export const REPO = "a11ign/nbl-ui-netbox";
export const OTHER = "a11ign/other-repo";
const SELF = "worker-bot";

/** What a finished run holds: its pull request's repository, the run's plan paths, a second repository it has a pull request in, and the branch it is stacked on. */
export type RunGiven = Readonly<{ repo: string; paths?: readonly string[]; alsoIn?: string; stackedOn?: string }>;

type Host = ReturnType<typeof createFakeCodeHost>;

/**
 * The hinted read of the pull request of run `number`, done.
 * @param board the board under test
 * @param number which run, from 1
 */
export async function settledHint(board: Board, number: number): Promise<void> {
  await board.pool.hintedReads().readPulls([board.url(number)]);
  await asked(board);
}

/** The reads nothing waited for, and the pass a queued round woke, finished, on `board`. */
export async function asked(board: Board): Promise<void> {
  await settled();
  await Promise.all([readsSettled(), wokenPassFinished(), board.pool.startReadsSettled()]);
}

export type Board = Awaited<ReturnType<typeof finishedRuns>>;

/**
 * A board with one finished run for each of `given`: NBF-1, NBF-2, and so on, whose pull requests are numbered alike.
 * @param given what each run holds
 */
export async function finishedRuns(given: readonly RunGiven[]) {
  await loadReviewerGate();
  const fixture = poolFixture({ keys: given.map((_run, at) => `NBF-${at + 1}`), tickets: { reviewer: "atomic", drafts: false }, now: () => T0 });
  const host = createFakeCodeHost(SELF);
  const urls = finishAll(fixture, host, given);
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const pool = fixture.restart({ codeHost: host, reviewer });
  return { pool, host, reviewer, stateDir: fixture.settings.stateDir, ...reading(host, urls), ...changing(host, urls), entry: (n: number) => fixture.entry(`NBF-${n}`) };
}

/**
 * Makes every run of the fixture finished, and returns each one's pull requests.
 * @param fixture the pool over fakes
 * @param host the code host the pull requests are on
 * @param given what each run holds
 */
function finishAll(fixture: ReturnType<typeof poolFixture>, host: Host, given: readonly RunGiven[]): readonly Readonly<Record<string, string>>[] {
  const queue = fixture.store.get();
  const runs = given.map((run, at) => pullsOfRun(host, run, at + 1));
  fixture.store.set({ ...queue, entries: queue.entries.map((entry, at) => finished(entry, given[at], runs[at])) });
  return runs;
}

/**
 * The pull requests of run `number`, on the host, by repository.
 * @param host the code host
 * @param run what the run holds
 * @param number the run's number
 */
function pullsOfRun(host: Host, run: RunGiven, number: number): Readonly<Record<string, string>> {
  const repos = [run.repo, ...(run.alsoIn === undefined ? [] : [run.alsoIn])];
  return Object.fromEntries(repos.map((repo) => [repo, host.seedPull(repo, number, { head: `h${number}`, base: run.stackedOn ?? "main", files: [`run-${number}.ts`] }).url]));
}

/**
 * `entry` as the board holds it once its worker pushed and ended.
 * @param entry the queued run
 * @param run what the run holds
 * @param urls its pull requests, by repository
 */
function finished(entry: Entry, run: RunGiven, urls: Readonly<Record<string, string>>): Entry {
  const prs = Object.entries(urls).map(([repo, url]) => ({ repo: repo.split("/")[1], url }));
  const stackBase = run.stackedOn === undefined ? {} : { stackBase: { key: "NBF-9", repo: prs[0].repo, branch: run.stackedOn, sha: "base-head" } as Entry["stackBase"] };
  return { ...entry, ...stackBase, phase: "finished", finishedAt: T0, outcome: { kind: "ready-pr", prs } as Outcome, paths: run.paths, pullStates: Object.fromEntries(prs.map(({ url }) => [url, "open" as const])) };
}

/**
 * What a test reads of the calls made to the host.
 * @param host the code host
 * @param urls each run's pull requests
 */
function reading(host: Host, urls: readonly Readonly<Record<string, string>>[]) {
  const url = (n: number, repo?: string): string => (repo === undefined ? Object.values(urls[n - 1])[0] : urls[n - 1][repo]);
  const made = (start: string): number => host.calls.filter((call) => call.startsWith(start)).length;
  return { url, made, reads: (n: number): number => made(`readPullFeedback ${url(n)}`) };
}

/**
 * What a test changes on the pull requests after the runs ended.
 * @param host the code host
 * @param urls each run's pull requests
 */
function changing(host: Host, urls: readonly Readonly<Record<string, string>>[]) {
  const pull = (number: number, repo?: string) => host.pullAt(repo === undefined ? Object.values(urls[number - 1])[0] : urls[number - 1][repo])!;
  return {
    review: (number: number, state: "CHANGES_REQUESTED"): void => void (pull(number).reviews = [{ author: reviewerLogin(), state, commit: pull(number).head, at: T0 + 1000 }]),
    comment: (number: number): void => void (pull(number).feedback = { feedbackAt: T0 + 1000, authors: ["a-person"] }),
    fail: (number: number, repo?: string): void => void (pull(number, repo).feedback = { failing: ["gate"], failures: [{ name: "gate", detailsUrl: null }] }),
    unreadable: (): void => answerReadsWith(host, async () => null),
    holdNextRead: () => holdNextRead(host),
  };
}

/**
 * Has `host` answer each feedback read with `read` from now on.
 * @param host the code host
 * @param read what answers
 */
function answerReadsWith(host: Host, read: NonNullable<Host["readPullFeedback"]>): void {
  Object.assign(host, { readPullFeedback: read });
}

/**
 * Holds the answer of the watch's next feedback read, which is taken at once: `reached` settles when it is, and `release` lets it go. The restack's reads, made as no account of the board's, pass by.
 * @param host the code host
 */
function holdNextRead(host: Host) {
  const read = host.readPullFeedback!.bind(host);
  const [gate, reached] = [latch(), latch()];
  answerReadsWith(host, async (...asking) => {
    if (asking[1] !== SELF) return read(...asking);
    answerReadsWith(host, read);
    return heldUntil(gate, reached, await read(...asking));
  });
  return { reached: reached.opened, release: gate.open };
}

/**
 * `answer`, once `gate` is open, having opened `reached`.
 * @param gate what lets the answer go
 * @param reached what says it was taken
 * @param answer what the host answered
 */
async function heldUntil<Answer>(gate: ReturnType<typeof latch>, reached: ReturnType<typeof latch>, answer: Answer): Promise<Answer> {
  reached.open();
  await gate.opened;
  return answer;
}

/** A promise, and what resolves it. */
function latch() {
  let open = (): void => undefined;
  const opened = new Promise<void>((resolve) => { open = resolve; });
  return { opened, open };
}
