// @ts-check
/**
 * module: the release-runs source of the board's signals (HEY-303): a release that failed on a default branch, which turns no pull request red
 *
 * On 2026-12-22 one changeset stopped every release for an hour and a half, and only a person reading the runs found out. Every {@link READ_EVERY_MS}, at a tracker refresh, the board reads how {@link RELEASE_WORKFLOW} stands on the default
 * branch of each repository it serves (`readWorkflowStanding`, contract 4.16), and writes one `release-failed` signal for each that failed, which `needs_attention` lists until a later release run succeeds. A repository whose standing
 * could not be told keeps the signal it had. A code host without the read is left alone.
 */
import { firstErrorLine } from "../../lib/text/first-error-line.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { WorkflowStanding } from "../../plugins/contracts/code-host/ci.types.ts";
import type { QueueFailureJob } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { isBoardStopping, untilStop } from "../pool/board-stop.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import { servedRepositories } from "../workflow-startups/sweep.ts";
import type { FailedStanding, ReleaseReads, RepositoryRead, SignalAbout, StandingContext } from "./sweep.types.ts";

/** How often each repository's release runs are read. */
export const READ_EVERY_MS = 10 * 60 * 1000;
/** The workflow file that releases a repository. */
export const RELEASE_WORKFLOW = "release.yml";
/** What a signal says in place of an error line it could not read. */
export const UNREAD_LINE = "its first error line could not be read";
/** What acts on a signal: nothing the board does. */
export const ACT = "no board action: fix what the line names on the default branch; the next release that succeeds clears this";

const KIND = "release-failed";

/** What the sweep reads beside the code host by default: the repositories the board serves. */
const defaultReads: ReleaseReads = { repositories: servedRepositories };

/** When each board last read to the end: in memory, so a restarted board reads at its first refresh. */
const lastRead = new WeakMap<PoolContext, number>();
/** The boards whose read is under way: a refresh that starts meanwhile leaves it to finish. */
const running = new WeakSet<PoolContext>();

/**
 * Write the release-runs signals of `ctx`'s board, when a read is due and none is under way, from the repositories `reads` gives.
 * @param context the board whose release runs are read
 * @param reads what the sweep reads beside the code host
 */
export async function syncReleaseRuns(context: PoolContext, reads: ReleaseReads = defaultReads): Promise<void> {
  if (!canReadStandings(context) || running.has(context) || !isDue(lastRead.get(context), context.now())) return;
  running.add(context);
  await readAllWhileRunning(context, reads);
}

/** Whether the code host of `context`'s board can read how a workflow stands. */
const canReadStandings = (context: PoolContext): context is StandingContext => hasFeatures(context.codeHost, "readWorkflowStanding");

/**
 * One read of `ctx`'s board, with the board marked as running for as long as it takes, even when the read fails.
 * @param context the board whose release runs are read
 * @param reads what the sweep reads beside the code host
 */
async function readAllWhileRunning(context: StandingContext, reads: ReleaseReads): Promise<void> {
  try {
    await readAll(context, reads);
  } finally {
    running.delete(context);
  }
}

/** Whether a read is due at `now`, the last one having ended its read at `last` (ms, or undefined for none since the board started). PURE. */
const isDue = (last: number | undefined, now: number): boolean => last === undefined || now - last >= READ_EVERY_MS;

/**
 * One read of every repository of `ctx`'s board, through `reads`: the signals written from it, and the time of the read kept.
 * @param context the board whose release runs are read
 * @param reads what the sweep reads beside the code host
 */
async function readAll(context: StandingContext, reads: ReleaseReads): Promise<void> {
  const { settings: { stateDir: stateDirectory }, now } = context;
  const at = now();
  const before = loadSignals(stateDirectory).filter(({ kind }) => kind === KIND);
  const signals: BoardSignal[] = [];
  const repositories = await reads.repositories(context);
  for (const repository of untilStop(repositories)) signals.push(...(await signalsOf({ ctx: context, before }, repository)));
  if (isBoardStopping()) return;
  setSignals(stateDirectory, "release-runs", signals);
  lastRead.set(context, at);
}

/** The signals of `repository` after its release is read through the code host of the board `ctx` (the sweep's `context`): one for a failed release, those held `before` for one that could not be read, and none otherwise. */
async function signalsOf({ ctx: context, before }: RepositoryRead, repository: string): Promise<readonly BoardSignal[]> {
  const { codeHost } = context;
  const target = `${repository}:${RELEASE_WORKFLOW}`;
  const standing = await standingOf(codeHost, repository);
  noteStandingRead(context, repository, standing);
  if (standing === null) return before.filter((signal) => signal.target === target);
  return standing.kind === "failed" ? [await signalOf(codeHost, { repository, target }, standing)] : [];
}

/** Tells the rule of repeated reads of `context` whether the release runs of `repository` were read: `standing` is null when they were not. */
function noteStandingRead(context: PoolContext, repository: string, standing: WorkflowStanding | null): void {
  const key = `release ${repository}`;
  if (standing !== null) return readAnswered(context, key);
  readMissed(context, { key, service: "github", everyMs: READ_EVERY_MS, words: `release runs: the release runs of ${repository} could not be read, or one is being re-run, so what was found of it stands until the next read`, undone: "releases that failed are not looked for" });
}

/** How the release of `repository` stands as `codeHost` reads it, or null when it could not be read: a read that rejects must not stop the sweep of every repository. */
async function standingOf(codeHost: Offering<CodeHost, "readWorkflowStanding">, repository: string): Promise<WorkflowStanding | null> {
  try {
    return await codeHost.readWorkflowStanding(repository, RELEASE_WORKFLOW);
  } catch {
    return null;
  }
}

/** The signal of a `failed` release of the repository of `about`, with the first error line of its first failed job, read through `codeHost`. */
async function signalOf(codeHost: CodeHost, about: SignalAbout, failed: FailedStanding): Promise<BoardSignal> {
  const { since, streak, runUrl } = failed;
  const [job] = failed.jobs;
  const where = job === undefined ? `in no job it lists: ${UNREAD_LINE}` : `in ${job.name}: ${await errorLineOf(codeHost, job)}`;
  const reason = `${about.repository} has not released since ${new Date(since).toISOString()}: ${streak} release run(s) failed, the newest ${where} (${runUrl})`;
  return { kind: KIND, key: null, reason, since, act: ACT, target: about.target };
}

/** The first error line of the log of `job`, read through `codeHost`, or {@link UNREAD_LINE} when there is no log or no line in it. */
async function errorLineOf(codeHost: CodeHost, job: QueueFailureJob): Promise<string> {
  try {
    return lineIn(await codeHost.readCheckLog(job.detailsUrl));
  } catch {
    return UNREAD_LINE;
  }
}

/** The first error line of a job's `log`, or {@link UNREAD_LINE} for no log and no line. PURE. */
function lineIn(log: string | null): string {
  const found = log === null ? null : firstErrorLine(log);
  return found !== null && "line" in found ? found.line : UNREAD_LINE;
}
