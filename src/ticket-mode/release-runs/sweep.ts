// @ts-check
/**
 * module: the release-runs source of the board's signals (HEY-303): a release that failed on a default branch, which turns no pull request red
 *
 * On 2026-12-22 one changeset stopped every release for an hour and a half, and only a person reading the runs found out. Every {@link READ_EVERY_MS}, at a tracker refresh, the board reads how {@link RELEASE_WORKFLOW} stands on the default
 * branch of each repository it serves (`readWorkflowStanding`, contract 4.16), and writes one `release-failed` signal for each that failed, which `needs_attention` lists until a later release run succeeds. A repository whose standing
 * could not be told keeps the signal it had. A code host without the read is left alone.
 */
import { firstErrorLine } from "../../lib/first-error-line.ts";
import type { CodeHost, QueueFailureJob, WorkflowStanding } from "../../plugins/contracts/code-host.ts";
import { type BoardSignal, loadSignals, setSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { log } from "../pool/pool-state.ts";
import { servedRepositories } from "../workflow-startups/sweep.ts";
import { isBoardStopping, untilStop } from "../pool/board-stop.ts";

/** How often each repository's release runs are read. */
export const READ_EVERY_MS = 10 * 60 * 1000;
/** The workflow file that releases a repository. */
export const RELEASE_WORKFLOW = "release.yml";
/** What a signal says in place of an error line it could not read. */
export const UNREAD_LINE = "its first error line could not be read";
/** What acts on a signal: nothing the board does. */
export const ACT = "no board action: fix what the line names on the default branch; the next release that succeeds clears this";

const KIND = "release-failed";

/** What the sweep reads beside the code host: the repositories the board serves (`owner/name`), and where a line is said. A test gives its own. */
export type ReleaseReads = Readonly<{ repositories: (ctx: PoolContext) => Promise<readonly string[]>; say: (line: string) => void }>;

/** When each board last read to the end: in memory, so a restarted board reads at its first refresh. */
const lastRead = new WeakMap<PoolContext, number>();
/** The boards whose read is under way: a refresh that starts meanwhile leaves it to finish. */
const running = new WeakSet<PoolContext>();

/** Write the release-runs signals of `ctx`'s board, when a read is due and none is under way, from the repositories and through the log `reads` gives. */
export async function syncReleaseRuns(ctx: PoolContext, reads: ReleaseReads = { repositories: servedRepositories, say: log }): Promise<void> {
  if (ctx.codeHost.readWorkflowStanding === undefined || running.has(ctx) || !isDue(lastRead.get(ctx), ctx.now())) return;
  running.add(ctx);
  await readAll(ctx, reads).finally(() => running.delete(ctx));
}

/** Whether a read is due at `now`, the last one having ended its read at `last` (ms, or undefined for none since the board started). PURE. */
const isDue = (last: number | undefined, now: number): boolean => last === undefined || now - last >= READ_EVERY_MS;

/** One read of every repository of `ctx`'s board, through `reads`: the signals written from it, and the time of the read kept. */
async function readAll(ctx: PoolContext, reads: ReleaseReads): Promise<void> {
  const { settings: { stateDir }, now } = ctx;
  const at = now();
  const before = loadSignals(stateDir).filter(({ kind }) => kind === KIND);
  const signals: BoardSignal[] = [];
  for (const repository of untilStop(await reads.repositories(ctx))) signals.push(...(await signalsOf({ codeHost: ctx.codeHost, say: reads.say, before }, repository)));
  if (isBoardStopping()) return;
  setSignals(stateDir, "release-runs", signals);
  lastRead.set(ctx, at);
}

/** What one read takes a repository with: the code host, where a line is said, and the signals the source held `before` the read. */
type RepositoryRead = Readonly<{ codeHost: CodeHost; say: ReleaseReads["say"]; before: readonly BoardSignal[] }>;

/** The signals of `repository` after its release is read through `codeHost`: one for a failed release, those held `before` for one that could not be read, which `say` is told, and none otherwise. */
async function signalsOf({ codeHost, say, before }: RepositoryRead, repository: string): Promise<readonly BoardSignal[]> {
  const target = `${repository}:${RELEASE_WORKFLOW}`;
  const standing = await standingOf(codeHost, repository);
  if (standing === null) {
    if (!isBoardStopping()) say(`release runs: the release runs of ${repository} could not be read, or one is being re-run, so what was found of it stands until the next read`);
    return before.filter((signal) => signal.target === target);
  }
  return standing.kind === "failed" ? [await signalOf(codeHost, { repository, target }, standing)] : [];
}

/** How the release of `repository` stands as `codeHost` reads it, or null when it could not be read: a read that rejects must not stop the sweep of every repository. */
async function standingOf(codeHost: CodeHost, repository: string): Promise<WorkflowStanding | null> {
  try {
    return await codeHost.readWorkflowStanding!(repository, RELEASE_WORKFLOW);
  } catch {
    return null;
  }
}

/** The signal of a `failed` release of the repository of `about`, with the first error line of its first failed job, read through `codeHost`. */
async function signalOf(codeHost: CodeHost, about: Readonly<{ repository: string; target: string }>, failed: Extract<WorkflowStanding, { kind: "failed" }>): Promise<BoardSignal> {
  const { since, streak, runUrl, jobs: [job] } = failed;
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
