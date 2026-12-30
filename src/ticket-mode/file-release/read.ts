/**
 * The release read (HEY-595): what an idle run still has unmerged, read in its worktrees beside the pass and never in it.
 *
 * WHEN. A run idle on a `working` note with a merged pull request of its step is read once when it first blocks a queued run on a file, again when the state of one of its pull requests changes, and otherwise at most every
 * five minutes while it still blocks one. A tick compares only fields already in memory, and reads no worktree.
 *
 * THE ORDER IS THE SAFETY. The mark is on disk before the tree is read, and the tree is read before the paths are freed: the reverse leaves a gap in which a woken worker edits a file already given away.
 */
import { join } from "node:path";

import { withinTime } from "../../install/time-limit.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { hasMergedStepPull, isIdleOnNote, isReadForThisWait, isWaitingOutside } from "../board-view/file-holds/file-release.ts";
import type { FileRelease } from "../board-view/file-holds/file-release.types.ts";
import { overlapHits } from "../board-view/file-holds/overlap-hold.ts";
import { workClaimOf } from "../board-view/file-holds/overlap-hold/claims.ts";
import { repositoryPath } from "../board-view/file-holds/overlap-hold/counted-paths.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { worktreesIn } from "../pool/pool-paths.ts";
import { log, messageOf, runPlace, update } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { READ_RETRY_MS } from "../queue/waits/start-reads.ts";
import { sayUnmarked, sharingRun, writeMark } from "./mark.ts";
import type { EntryChange, Found, NoteStamp, ReadResult } from "./read.types.ts";
import { unmergedFiles } from "./unmerged.ts";

/** How often a run that still blocks another is read again. */
const READ_AGAIN_MS = Math.max(READ_RETRY_MS, 5 * 60_000);

/** Whether `entry` waits on outside work, the states of its pull requests and the files of its open ones, as one string: a change reads the run again. PURE. */
const readAgainSignature = (entry: Entry): string => JSON.stringify([isWaitingOutside(entry), entry.pullStates ?? {}, openPulls(entry).map(({ url }) => entry.pullFiles?.[url] ?? null)]);

/** Whether the run `entry` could be read at all: idle on its note with a merged pull request of its step, and doing work and not planning. PURE. */
const isReadable = (entry: Entry): boolean => isIdleOnNote(entry) && entry.plan === undefined && entry.talk !== true && hasMergedStepPull(entry);

/**
 * The runs whose files are to be read now.
 * @param context the pool
 */
export function takeReleaseToRead(context: PoolContext): Entry[] {
  const { entries } = context.store.get();
  const readable = entries.filter(isReadable);
  if (readable.length === 0) return [];
  const blocking = blockingKeys(entries);
  const now = context.now();
  return readable.filter((entry) => {
    const isRead = isReadForThisWait(entry);
    if (isRead && entry.fileRelease?.seen !== readAgainSignature(entry)) return true;
    return blocking.has(entry.ticket.key) && (!isRead || now - (entry.fileRelease?.readAt ?? 0) >= READ_AGAIN_MS);
  });
}

/** The keys of the runs of `entries` that hold a queued run on a file or a repository. */
function blockingKeys(entries: readonly Entry[]): Set<string> {
  const queued = entries.filter((entry) => entry.phase === "queued");
  return new Set(queued.flatMap((entry) => overlapHits(entry, entries).filter(({ wait }) => wait.path !== null || wait.repoWide !== undefined).map(({ holder }) => holder.ticket.key)));
}

/**
 * Read each of `runs` and record what it gave up. Never throws.
 * @param context the pool
 * @param runs the runs to read
 */
export async function readReleases(context: PoolContext, runs: readonly Entry[]): Promise<void> {
  for (const run of runs) await readRelease(context, run);
}

/** The paths the run `entry` claims from its plan and pull requests, a claim on a whole repository being `<repo>:`. PURE. */
const claimedPaths = (entry: Entry): readonly string[] => {
  const { paths, repoWide } = workClaimOf(entry);
  return repoWide === null ? paths : [`${repoWide}:`];
};

async function readRelease(context: PoolContext, run: Entry): Promise<void> {
  const found = await readFound(context, run);
  record(context, run, { run, found, readAt: context.now() });
  await saveMark(context, run);
}

async function saveMark(context: PoolContext, run: Entry): Promise<void> {
  try {
    await writeMark(context, run);
  } catch (error) {
    sayUnmarked(run)(error);
  }
}

async function readFound(context: PoolContext, run: Entry): Promise<Found> {
  try {
    if (isWaitingOutside(run)) await markAhead(context, run);
    return await readUnmerged(context, run);
  } catch (error) {
    noteFailure(context, run, error);
    return { why: messageOf(error).split("\n", 1)[0] };
  }
}

/** `entry` with a record that says its mark is written, stamped for the note of `run`. PURE. */
const noteMarked = (entry: Entry, run: Entry): Entry => ({ ...entry, fileRelease: { ...(entry.fileRelease ?? { ...stampOf(run), readAt: 0, seen: "" }), marked: true } });

/** The working note of `run`, as a record is stamped with it. PURE. */
const stampOf = (run: Entry): NoteStamp => ({ at: run.working?.at ?? 0, idleSince: run.working?.idleSince ?? 0 });

/** Mark every path `run` claims, and those others hold, before its tree is read, as `context` has the run now. */
function markAhead(context: PoolContext, run: Entry): Promise<void> {
  updateSharing(context, run, (entry) => noteMarked(entry, run));
  const members = sharingRun(context, run);
  const claimed = members.flatMap(claimedPaths).map((path) => ({ path }));
  const out = members.flatMap((member) => member.fileRelease?.out ?? []);
  return writeMark(context, run, { paths: [...claimed, ...out], except: [] });
}

/** What the worktrees and the open pull requests of `run`, read through `context`, say is unmerged, as `<repo>:<path>`. */
async function readUnmerged(context: PoolContext, run: Entry): Promise<Found> {
  const { folder } = runPlace(context, run);
  const repositories = worktreesIn(folder);
  const read = await Promise.all(repositories.map((repository) => readRepository(context, run, repository)));
  const unreadClaims = sharingRun(context, run).flatMap(claimedPaths).filter((path) => !repositories.includes(repositoryPath(path)[0]));
  const unmerged = [...new Set([...read.flat(), ...openPullFiles(run), ...unreadClaims])];
  if (unmerged.length === 0 && openPulls(run).some(({ url }) => run.pullFiles?.[url] === undefined)) throw new Error("the files of its open pull request are not read yet");
  return { unmerged };
}

/** The files the open pull requests of `run` change, as far as they are read. PURE. */
const openPullFiles = (run: Entry): string[] =>
  openPulls(run).flatMap(({ url, repo }) => (run.pullFiles?.[url] ?? []).filter((file) => file !== "").map((file) => `${repo}:${file}`));

async function readRepository(context: PoolContext, run: Entry, repository: string): Promise<string[]> {
  const clone = context.settings.clones[repository];
  if (clone === undefined) throw new Error(`${repository} has no clone on this host`);
  const worktree = join(runPlace(context, run).folder, repository);
  const read = async (): Promise<string[]> => {
    await context.git(clone, ["fetch", "--quiet", "origin"]);
    return unmergedFiles(context.git, worktree, run.ticket.branch);
  };
  const files = await withinTime(context.readMs, `the read of ${run.ticket.key}'s unmerged files`, read());
  return files.map((file) => `${repository}:${file}`);
}

/** Record `result` on every ticket of `run`, as `context` has them, unless it woke or wrote a new note meanwhile: then nothing is released, and the pass that takes files back says where they stand. */
function record(context: PoolContext, run: Entry, result: ReadResult): void {
  const stamp = stampOf(run);
  updateSharing(context, run, (entry) => (isSameWait(entry, stamp) ? { ...entry, fileRelease: releaseOf(entry, result) } : entry));
}

/** Apply `change` to every ticket of `run` in the queue of `context`. */
function updateSharing(context: PoolContext, run: Entry, change: EntryChange): void {
  update(context, (queue) => {
    let next = queue;
    for (const { ticket } of sharingRun(context, run)) next = replace(next, ticket.key, change);
    return next;
  });
}

/** Whether `entry` is still idle on the note written `at` that time and idle since `idleSince`. PURE. */
const isSameWait = (entry: Entry, { at, idleSince }: NoteStamp): boolean =>
  isIdleOnNote(entry) && entry.working?.at === at && entry.working.idleSince === idleSince;

/** The record of `entry` after a read of `run` that `found` this at `readAt`: paths are given up only when the run was marked before its tree was read. PURE. */
function releaseOf(entry: Entry, { run, found, readAt }: ReadResult): FileRelease {
  const read = { ...stampOf(run), readAt, seen: readAgainSignature(run) };
  if (found.unmerged === undefined) return failedRelease(entry.fileRelease, { ...read, why: found.why });
  const { unmerged } = found;
  if (isWaitingOutside(run) && isWaitingOutside(entry)) return { ...read, unmerged, released: claimedPaths(entry).filter((path) => !unmerged.includes(path)) };
  return { ...read, unmerged, ...(entry.fileRelease?.out && { out: entry.fileRelease.out }) };
}

/** The record after a failed `read`: a release that stood `before` is not undone, since the idle run's tree has not moved and another run may hold the paths by now. PURE. */
function failedRelease(before: FileRelease | undefined, read: FileRelease): FileRelease {
  if (before?.released === undefined) return { ...read, ...(before?.out && { out: before.out }) };
  return { ...before, ...withoutKeys(read, "why") };
}

function noteFailure(context: PoolContext, run: Entry, error: unknown): void {
  if (!context.recordSaid.has(`release:${run.ticket.key}`)) log(`${run.ticket.key}: its unmerged files could not be read, so it keeps its files: ${messageOf(error)}`);
  context.recordSaid.add(`release:${run.ticket.key}`);
}
