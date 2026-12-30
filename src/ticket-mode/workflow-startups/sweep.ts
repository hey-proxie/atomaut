// @ts-check
/**
 * The workflow-startups source of the board's signals (A11-534). Every {@link READ_EVERY_MS}, at a tracker refresh, it reads the newest {@link RUNS_READ} workflow runs of each repository the board serves through the code host
 * (`recentWorkflowRuns`, contract 4.7), finds the workflows stuck on an event (`detect.ts`), keeps them in its record (`state.ts`), and writes one `workflow-not-starting` signal for each (`../board-signals/store.ts`), which
 * `needs_attention` lists. A trigger that never starts ends `startup_failure` with no job and turns no check red, so without this nothing reports it. A code host without the read is left alone and given no signal.
 * A stuck trigger is checked at every read against its workflow file on the default branch (`readRepoPath`, contract 4.5; A11-605): once the file is gone, or its `on:` no longer names the event, no run on it is ever created, so none that
 * started would clear it, and it is dropped. A file that cannot be read or parsed drops nothing.
 */
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { RepositoryPathRead } from "../../plugins/contracts/code-host-repository-path.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { isBoardStopping, untilStop } from "../pool/board-stop.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import type { OriginReader } from "../reviewer-port/reviewer-port.types.ts";
import { reviewedRepositoriesOf, warmOrigins } from "../reviewer-port/reviewer-port/clone-repositories.ts";
import { declaredEvents, STARTUP_FAILURE, stillStuck, withoutUndeclared, workflowTarget } from "./detect.ts";
import type { DeclaredEvents, DeclaredIn, StuckWorkflow } from "./detect.types.ts";
import { loadStartups, saveStartups } from "./state.ts";
import type { StartupsRecord } from "./state.types.ts";
import type { FileCheck, HostedReads, RepositoryRead, StartupReads, StuckReport } from "./sweep.types.ts";

/** How often the runs are read: one call per repository each time. The incident this answers went unseen for 20 hours. */
export const READ_EVERY_MS = 10 * 60 * 1000;
/** How many of a repository's newest runs are read: one page, which covers several runs of every workflow in agent-org's busiest hour. */
export const RUNS_READ = 100;

/** What a signal says of the error: GitHub serves the text the run page shows through no API (`plugins/github/workflow-runs/workflow-runs.ts`). */
export const NO_ERROR_TEXT = "GitHub serves no error text for it; read it on the run page";
/** What acts on a signal: nothing the board does. */
export const ACT = "no board action: fix the workflow's trigger or the repository's Actions policy; see the run page";

/** When each board last read its runs to the end: in memory, so a restarted board reads at its first refresh. */
const lastRead = new WeakMap<PoolContext, number>();
/** The boards whose read is under way: a refresh that starts meanwhile leaves it to finish. */
const running = new WeakSet<PoolContext>();

/**
 * Write the workflow-startups signals of `context`'s board, when a read is due and none is under way, from the repositories and through the log `reads` gives. A repository whose runs could not be read keeps what the record held of
 * it, and the log says so. A read that fails as a whole (the repositories could not be listed, the record could not be read) rejects, which the board-signals sweep logs, and is tried again at the next refresh.
 */
export async function syncWorkflowStartups(context: PoolContext, reads?: StartupReads): Promise<void> {
  const { codeHost } = context;
  if (!hasFeatures(codeHost, "recentWorkflowRuns") || running.has(context) || !isDue(lastRead.get(context), context.now())) return;
  running.add(context);
  await readMarkingRunning(context, { ...(reads ?? { repositories: servedRepositories, say: log }), codeHost });
}

/**
 * One read of the board, with the board marked as reading until the read ends, however it ends.
 * @param context the board's context
 * @param reads the repositories to read, the log the lines are said through and the code host that lists the runs
 */
async function readMarkingRunning(context: PoolContext, reads: HostedReads): Promise<void> {
  try {
    await readAll(context, reads);
  } finally {
    running.delete(context);
  }
}

/** Whether a read is due at `now`, the last one having ended its read at `last` (ms, or undefined for none since the board started). PURE. */
const isDue = (last: number | undefined, now: number): boolean => last === undefined || now - last >= READ_EVERY_MS;

/** One read of every repository of `context`'s board, through `reads`: the record and the signals written from it, and the time of the read kept. */
async function readAll(context: PoolContext, reads: HostedReads): Promise<void> {
  const { settings: { stateDir }, now } = context;
  const at = now();
  const before = loadStartups(stateDir);
  const after: Record<string, readonly StuckWorkflow[]> = {};
  const repositories = await reads.repositories(context);
  for (const repository of untilStop(repositories)) after[repository] = await readRepository({ ctx: context, reads, before }, repository);
  if (isBoardStopping()) return;
  saveStartups(stateDir, after);
  setSignals(stateDir, "workflow-startups", signalsOf(after));
  lastRead.set(context, at);
}

/**
 * The workflows of `repository` stuck after its runs are read through the code host of `context`'s board, each checked against its workflow file as it is now on the default branch ({@link withoutUndeclaredFiles}): a trigger the file no longer
 * declares can create no run, so no run that started would ever clear it. When the runs could not be read, those the record held `before`, and the rule of repeated reads is told.
 * @param read the board's context (`ctx`), the code host and the log the lines are said through (`reads`) and the record as it was before this read (`before`)
 * @param repository the repository whose runs are read
 */
async function readRepository(read: RepositoryRead, repository: string): Promise<readonly StuckWorkflow[]> {
  const { ctx, reads, before } = read;
  const previous = before[repository] ?? [];
  const runs = await recentRunsOrNull(reads.codeHost, repository);
  noteRunsRead(ctx, repository, runs);
  if (runs === null) return previous;
  const { kept, lines } = await withoutUndeclaredFiles({ codeHost: ctx.codeHost, repository, previous }, stillStuck(previous, runs));
  for (const line of lines) reads.say(line);
  return kept;
}

/** Tells the rule of repeated reads of `context` whether the workflow runs of `repository` were read: `runs` is null when they were not. */
function noteRunsRead(context: PoolContext, repository: string, runs: Awaited<ReturnType<typeof recentRunsOrNull>>): void {
  const key = `startups ${repository}`;
  if (runs !== null) return readAnswered(context, key);
  readMissed(context, { key, service: "github", everyMs: READ_EVERY_MS, words: `workflow startups: the workflow runs of ${repository} could not be read, so what was found of it stands until the next read`, undone: "workflows that do not start are not looked for" });
}

/** The recent workflow runs of `repository` through `codeHost`, or null when they cannot be read. */
async function recentRunsOrNull(codeHost: HostedReads["codeHost"], repository: string) {
  try {
    return await codeHost.recentWorkflowRuns(repository, RUNS_READ);
  } catch {
    return null;
  }
}

/**
 * The triggers of `stuck` that remain once each is checked against its workflow file at the default branch of the repository of `check` (`kept`), and the lines to say of those dropped (`lines`). Only a trigger reported before is said to be dropped,
 * so the log does not repeat itself while the failures a fixed workflow left stay among the newest runs.
 */
async function withoutUndeclaredFiles(check: FileCheck, stuck: readonly StuckWorkflow[]): Promise<Readonly<StuckReport>> {
  const declared = await declaredBy(check.codeHost, check.repository, stuck);
  const kept = withoutUndeclared(stuck, declared);
  const dropped = stuck.filter((each) => !kept.includes(each) && check.previous.some(({ workflow, event }) => workflow === each.workflow && event === each.event));
  return { kept, lines: dropped.map((each) => droppedLine(check.repository, each, declared)) };
}

/** The line the log says of `trigger`, a trigger of `repository` that was reported and now is not, with why: `declared` says its file is gone, or no longer names its event. PURE. */
const droppedLine = (repository: string, trigger: StuckWorkflow, declared: DeclaredEvents): string =>
  `workflow startups: ${repository} ${trigger.workflow} ${declared.get(trigger.workflow) === "missing" ? "is gone from its default branch" : `no longer declares ${trigger.event} on its default branch`}, so it is no longer reported`;

/**
 * What the workflow files of `stuck` declare at the default branch of `repository`, each path read once through `codeHost`'s `readRepoPath` (contract 4.5): `"missing"` for a file that is gone, its events for a text that parses, and unreadable for
 * everything else (a read that answered null or rejected, a file that is binary, too large or a directory, a text that does not parse). A code host without `readRepoPath` is asked nothing and answers for no path. A path no entry is
 * for, and an unreadable one, both keep a trigger stuck. Read at every sweep, not only for a trigger with no run in the window, because the failures a fixed workflow left stay in the window for about a day and would find it stuck again.
 */
export async function declaredBy(codeHost: Pick<CodeHost, "readRepoPath">, repository: string, stuck: readonly Pick<StuckWorkflow, "workflow">[]): Promise<DeclaredEvents> {
  const read = codeHost.readRepoPath?.bind(codeHost);
  if (read === undefined) return new Map();
  const paths = [...new Set(stuck.map(({ workflow }) => workflow))];
  const answers = await Promise.all(paths.map(async (path) => [path, isWorkflowFile(path) ? declaredIn(await readOrNull(read, repository, path)) : { unreadable: "not a workflow file of the repository" }] as const));
  return new Map(answers);
}

/** Whether `path`, the path a run reports for its workflow, is a workflow file of the repository itself (`.github/workflows/<name>.yml`) that `readRepoPath` can read: a run of Dependabot's own is `dynamic/dependabot/...`, which no file holds. PURE. */
const isWorkflowFile = (path: string): boolean => /^\.github\/workflows\/[^/@]+\.ya?ml$/.test(path);

/** What `read` answers for `path` of `repository`, or null when it rejects or throws: one file that cannot be read must not stop the sweep of every repository. */
async function readOrNull(read: NonNullable<CodeHost["readRepoPath"]>, repository: string, path: string): Promise<RepositoryPathRead | null> {
  try {
    return await read(repository, path);
  } catch {
    return null;
  }
}

/** What a workflow file's `answer` declares: `"missing"` for the host's 404, the events of a text that parses, and unreadable for every other answer (none, binary, a directory, too large) and for a text that does not parse. PURE. */
function declaredIn(answer: RepositoryPathRead | null): DeclaredIn {
  if (answer?.kind === "missing") return "missing";
  if (answer?.kind !== "file") return { unreadable: "the code host gave no text for the file" };
  return declaredEvents(answer.text) ?? { unreadable: "the text has no readable `on:`" };
}

/**
 * The repositories `context`'s board serves: those the reviewer gate names (`reviewedRepositoriesOf`), as the reviewers' sweeps read them. A board whose gate is not loaded (it starts no reviewer) or does not load still serves its
 * clones, which are then the repositories their `origin` remotes name, as the code host reads a remote.
 */
export async function servedRepositories(context: PoolContext): Promise<readonly string[]> {
  const { settings: { clones }, codeHost } = context;
  const remote = await warmOrigins(clones, context.deps.originRun);
  try {
    return reviewedRepositoriesOf(clones, remote);
  } catch {
    return cloneRepositories(clones, remote, codeHost);
  }
}

/** The repositories (`owner/name`) of `clones` by their `origin`, read through `remote` and named by `codeHost`; a clone with none it knows is left out. PURE. */
export function cloneRepositories(clones: Readonly<Record<string, string>>, remote: OriginReader, codeHost: Pick<CodeHost, "repositories">): string[] {
  const named = Object.values(clones).map((path) => {
    const url = remote(path);
    return url === undefined ? undefined : codeHost.repositories?.repositoryOfRemote(url)?.fullName;
  });
  return [...new Set(named.filter((name): name is string => name !== undefined))];
}

/** One signal for each workflow `record` holds stuck, by repository. PURE. */
export const signalsOf = (record: StartupsRecord): BoardSignal[] => Object.entries(record).flatMap(([repository, stuck]) => stuck.map((each) => signalOf(repository, each)));

/** The signal for `stuck`, a workflow of `repository`, naming its path, name and event, its streak and first failing run, and dated from that run. PURE. */
function signalOf(repository: string, stuck: StuckWorkflow): BoardSignal {
  const { workflow, name, event, streak, first } = stuck;
  const reason = `${repository} ${name} (${workflow}, on ${event}): the last ${streak} runs ended ${STARTUP_FAILURE}, from ${first.url}: ${NO_ERROR_TEXT}`;
  return { kind: "workflow-not-starting", key: null, reason, since: first.createdAt, act: ACT, target: workflowTarget(repository, stuck) };
}
