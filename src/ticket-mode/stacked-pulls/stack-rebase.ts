// @ts-check
import { mkdirSync, writeFileSync } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { withoutKeys } from "../../lib/values/without-keys.ts";
import { leftAlone } from "../board-view/pull-status-and-notes/pull-watch.ts";
import type { StackBaseRecord } from "../board-view/view-types-and-filters.ts";
import { regenerationWords } from "../generated-files/conflict-words.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { find } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { conflictLine } from "../worker-files/worker-files.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import type { AfterMergeOptions, ClearRun, Conflict, MergeBaseInput, MergedInInput, MergeResult, PushedResultRequest, PushOrRefusalRequest, RefUpdate, StackBaseFile } from "./stack-rebase.types.ts";

/** The file `ticket:worktree --from` writes beside a ticket's files: the repository, branch and commit its worktree was made from. */
export const STACK_BASE_FILE = "stack-base.json";

/**
 * Whether the branch of the run `entry` may be merged into: the run is finished, and no workspace is open in it. PURE.
 * @param entry the run
 */
export const isMergeable = (entry: Entry): boolean => entry.phase === "finished" && entry.workspace === undefined;

/**
 * Whether a moved blocker branch is merged into the branch of the run `entry` and pushed: it is {@link mergeable}, and the board does not leave it alone ({@link leftAlone}). It asks for no
 * open pull request, unlike the base merge: a run that pushed its branch and opened none is merged into as well. No run (`undefined`) is merged into. PURE.
 * @param entry the run, or undefined when there is none
 */
export const shouldMergeMovedBlocker = (entry: Entry | undefined): boolean => entry !== undefined && isMergeable(entry) && !leftAlone(entry);

/**
 * The stacked branch a run carries now, as the queue holds it: a merge writes it back on top of what is there, not on a copy read before it. PURE.
 * @param queue the queue as it is now
 * @param key the run's ticket key
 * @param fallback the record to use when the queue holds none
 */
export const stackBaseIn = (queue: Queue, key: string, fallback: StackBaseRecord): StackBaseRecord => find(queue, key)?.stackBase ?? fallback;

/**
 * The first line of an error, which is the one a board row can show. PURE.
 * @param error the thrown value
 */
export const firstLine = (error: unknown): string => String((error as Error)?.message ?? error).split("\n", 1)[0];

/**
 * The commit `branch` is at on the remote of `clone`, or null when it is not pushed there.
 * @param git the git runner
 * @param clone the clone's folder
 * @param branch the branch's name
 */
export async function remoteHead(git: Git, clone: string, branch: string): Promise<string | null> {
  return parseRemoteHead(await git(clone, ["ls-remote", "origin", `refs/heads/${branch}`]), branch);
}

/**
 * The commit a remote branch is at, from `git ls-remote origin refs/heads/<branch>`: its line's sha when the ref is exactly that branch, else null (the branch
 * is not pushed). PURE over that command's output.
 * @param lsRemote the output of that command
 * @param branch the branch's name
 */
export function parseRemoteHead(lsRemote: string, branch: string): string | null {
  const line = lsRemote.split("\n").find((text) => text.trim() !== "");
  if (line === undefined) return null;
  const [sha, ref] = line.split("\t", 2);
  return ref === `refs/heads/${branch}` && /^[0-9a-f]{40,64}$/.test(sha) ? sha : null;
}

/**
 * Whether a run's stack is due a merge: the blocker's branch is pushed (`head`) at a commit other than the one the run last merged in, and no conflict was
 * found against that head. A conflict is the worker's to resolve, so the same head is not merged again. PURE.
 * @param record the run's stack record
 * @param head the commit the blocker's branch is pushed at, or null when it is not pushed
 */
export function isMergeDue(record: Pick<StackBaseRecord, "sha" | "conflict">, head: string | null): head is string {
  return head !== null && head !== record.sha && record.conflict?.head !== head;
}

/**
 * The path of a ticket's `stack-base.json`, beside its brief.
 * @param settings the ticket settings
 * @param key the ticket's key
 */
export const stackBaseFile = (settings: TicketSettings, key: string): string => join(ticketDirectory(settings, key), STACK_BASE_FILE);

/**
 * Run `clear`, which removes the record at `path`, and write the record back when it still describes a worktree under `folder`: that tree is still built on the base (HEY-567).
 * @param path the `stack-base.json` to keep
 * @param folder the folder that holds the ticket's worktrees
 * @param clear removes the earlier round's files
 */
export async function keepingStackBase(path: string, folder: string, clear: ClearRun): Promise<void> {
  const record = await readStackBase(path);
  clear();
  if (record !== null && await isPresent(join(folder, record.repo))) writeStackBase(path, record);
}

/**
 * Read a ticket's `stack-base.json`, or null when there is none or it is not the record `writeStackBase` writes.
 * @param path the file to read
 */
export async function readStackBase(path: string): Promise<StackBaseFile | null> {
  try {
    const { repo, branch, sha } = (JSON.parse(await readFile(path, "utf8")) ?? {}) as Record<string, unknown>;
    return typeof repo === "string" && typeof branch === "string" && typeof sha === "string" ? { repo, branch, sha } : null;
  } catch {
    return null;
  }
}

/**
 * Write a ticket's `stack-base.json`, creating its folder.
 * @param path the file to write
 * @param base the record to write
 */
export function writeStackBase(path: string, base: StackBaseFile): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(base)}\n`);
}

const isPresent = async (path: string): Promise<boolean> => {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
};

/**
 * The ref that keeps a stack's base commit reachable in its repository's clone, so a force-pushed-away commit survives `gc`. PURE.
 * @param ticket the run's ticket key
 * @param blocker the blocker's ticket key
 */
export const stackRef = (ticket: string, blocker: string): string => `refs/agent-org/stack/${ticket}/${blocker}`;

/**
 * Point `ref` at `sha` in `clone`.
 * @param git the git runner
 * @param clone the clone's folder
 * @param options the ref to point and the commit to point it at
 * @param options.ref the ref to point
 * @param options.sha the commit to point it at
 */
export async function protectStack(git: Git, clone: string, options: RefUpdate): Promise<void> {
  const { ref, sha } = options;
  await git(clone, ["update-ref", ref, sha]);
}

/**
 * Delete `ref` in `clone`, once the run it protects has finished and its pull requests have merged or closed.
 * @param git the git runner
 * @param clone the clone's folder
 * @param ref the ref to delete
 */
export async function releaseStack(git: Git, clone: string, ref: string): Promise<void> {
  await git(clone, ["update-ref", "-d", ref]);
}

/**
 * Merge the blocker's branch, `base.branch` on the remote, into the run's branch, `own`, in `worktree`, and push the run's own branch to `own` plainly: no
 * lease and no force, so a branch the remote moved on is refused. A merge that conflicts is aborted and the branch is left as it was, its files named. A
 * refused push puts the branch back where it was before the merge. A merge with nothing to bring in pushes nothing.
 *
 * The pool does the merge, not the worker, since the worker is told not to rebase, merge the base in or force-push. The merge commits as the run's last committer, so no identity is invented and a machine with no git identity of its own can still merge. A conflict is the worker's to resolve in a conflict round, which is why a conflicting merge is aborted.
 * @param given the merge's inputs
 * @param given.git the git runner
 * @param given.worktree the run's worktree
 * @param given.own the run's own branch
 * @param given.base the blocker's branch and the stack's base commit
 */
export async function mergeBaseIn({ git, worktree, own, base }: MergeBaseInput): Promise<MergeResult> {
  const fetchError = await fetchFailure(git, worktree, base.branch);
  if (fetchError !== null) return { ok: false, reason: fetchError };
  const toText = await git(worktree, ["rev-parse", `origin/${base.branch}`]);
  const to = toText.trim();
  await catchUp(git, worktree, own);
  const beforeText = await git(worktree, ["rev-parse", "HEAD"]);
  const before = beforeText.trim();
  const unmerged = await mergeOrFailure(git, worktree, base.branch);
  if (unmerged !== null) return unmerged;
  return pushedResult({ git, worktree, own, base, to, before });
}

async function fetchFailure(git: Git, worktree: string, branch: string): Promise<string | null> {
  try {
    await git(worktree, ["fetch", "--quiet", "origin", branch]);
    return null;
  } catch (error) {
    return `could not fetch ${branch}: ${firstLine(error)}`;
  }
}

async function mergeOrFailure(git: Git, worktree: string, branch: string): Promise<MergeResult | null> {
  const log = await git(worktree, ["log", "-1", "--format=%cn%n%ce", "HEAD"]);
  const committer = log.split("\n");
  const identity = ["-c", `user.name=${committer[0]}`, "-c", `user.email=${committer[1]}`];
  try {
    await git(worktree, [...identity, "merge", "--no-edit", `origin/${branch}`]);
    return null;
  } catch (error) {
    return unmergedResult(git, worktree, error);
  }
}

async function unmergedResult(git: Git, worktree: string, error: unknown): Promise<MergeResult> {
  const listed = await conflictedFilesOrEmpty(git, worktree);
  const files = listed.trim().split("\n").filter((file) => file !== "");
  await abortMerge(git, worktree);
  return files.length > 0 ? { ok: false, reason: `conflicted in ${files.join(", ")}`, conflict: files } : { ok: false, reason: `could not be merged: ${firstLine(error)}` };
}

/**
 * The files a merge left unmerged in `worktree`, as git lists them, or nothing when git cannot say.
 * @param git the git runner
 * @param worktree the run's worktree
 */
async function conflictedFilesOrEmpty(git: Git, worktree: string): Promise<string> {
  try {
    return await git(worktree, ["diff", "--name-only", "--diff-filter=U"]);
  } catch {
    return "";
  }
}

/**
 * Abort the merge in `worktree`, if there is one to abort.
 * @param git the git runner
 * @param worktree the run's worktree
 */
async function abortMerge(git: Git, worktree: string): Promise<void> {
  try {
    await git(worktree, ["merge", "--abort"]);
  } catch {
    return;
  }
}

async function pushedResult(request: PushedResultRequest): Promise<MergeResult> {
  const { git, worktree, own, base, to, before } = request;
  const mergedText = await git(worktree, ["rev-parse", "HEAD"]);
  const merged = mergedText.trim();
  if (merged === before) return { ok: true, from: base.sha, to, moved: false };
  const refused = await pushOrRefusal({ git, worktree, own, before });
  if (refused !== null) return refused;
  return { ok: true, from: base.sha, to, moved: true, pushed: { from: before, to: merged } };
}

async function pushOrRefusal(request: PushOrRefusalRequest): Promise<MergeResult | null> {
  const { git, worktree, own, before } = request;
  try {
    await git(worktree, ["push", "origin", `HEAD:${own}`]);
    return null;
  } catch (error) {
    await resetQuietly(git, worktree, before);
    return { ok: false, reason: `was refused by the remote: ${firstLine(error)}` };
  }
}

/**
 * Put `worktree` back on `before`, if git can.
 * @param git the git runner
 * @param worktree the run's worktree
 * @param before the commit to reset to
 */
async function resetQuietly(git: Git, worktree: string, before: string): Promise<void> {
  try {
    await git(worktree, ["reset", "--hard", before]);
  } catch {
    return;
  }
}

/**
 * Brings the worktree up to the run's own branch on the remote, when the remote is ahead of it and holds every commit it has: a fast-forward, so nothing is lost. The branch moves without the worktree when anyone else pushes to it, and a merge made on the stale head would be refused by the remote on every sweep. A worktree with a commit the remote does not hold is left as it is, so the push is refused and that commit is never dropped. A fetch or fast-forward that fails leaves it as it is too.
 * @param git the git runner
 * @param worktree the run's worktree
 * @param own the run's own branch
 */
async function catchUp(git: Git, worktree: string, own: string): Promise<void> {
  try {
    await fastForwardOwn(git, worktree, own);
  } catch {
    // Not pushed yet, diverged, or unreadable: the merge goes on from the worktree's own head.
  }
}

async function fastForwardOwn(git: Git, worktree: string, own: string): Promise<void> {
  await git(worktree, ["fetch", "--quiet", "origin", own]);
  await git(worktree, ["merge-base", "--is-ancestor", "HEAD", "FETCH_HEAD"]);
  await git(worktree, ["merge", "--ff-only", "--quiet", "FETCH_HEAD"]);
}

/**
 * Whether `head` is already in the run's branch, as a worker's round merged it in by hand (`git merge-base --is-ancestor`). Nothing is fetched: a head that is
 * in the branch is in the clone, and the blocker's branch may be deleted by now. A git that cannot say says no, and the next sweep asks again.
 * @param given the git runner, the worktree and the head to look for
 * @param given.git the git runner
 * @param given.worktree the run's worktree
 * @param given.head the commit to look for in the run's branch
 */
export async function isMergedIn({ git, worktree, head }: MergedInInput): Promise<boolean> {
  try {
    await git(worktree, ["merge-base", "--is-ancestor", head, "HEAD"]);
    return true;
  } catch {
    return false;
  }
}

/**
 * The record after a merge attempt: on success the run is branched from the new head, with the merge kept for the board; a conflict is recorded against
 * that head, and `capped` (the board's round cap) when the board's rounds were used up before it; any other failure keeps its branch and is tried again on
 * the next sweep. A record a rebase wrote before is dropped. A merge that brought nothing in, as when the worker merged the head itself, is not one atomaut made, so nothing is claimed for it. PURE.
 * @param record the run's stack record
 * @param head the blocker's new head
 * @param options the result of the merge attempt, the time, and the board's round cap
 * @param options.result the result of the merge attempt
 * @param options.now the time, for the merge's record
 * @param options.capped the board's round cap, when its rounds were used up before this merge
 */
export function afterMerge(record: StackBaseRecord, head: string, options: AfterMergeOptions): StackBaseRecord {
  const { result, now, capped } = options;
  const rest = withoutKeys(record, "failed", "rebased");
  if (!result.ok) {
    if (result.conflict === undefined) return { ...rest, seen: head };
    return { ...rest, seen: head, conflict: { head, files: result.conflict, ...(capped !== undefined && { capped }) } };
  }
  const kept = withoutKeys(rest, "seen", "conflict");
  return result.moved ? { ...kept, sha: result.to, merged: { from: result.from, to: result.to, at: now } } : { ...kept, sha: result.to };
}

/**
 * The record once its conflicting head is in the run's branch: the run is branched from that head now, and the conflict is no longer named. PURE.
 * @param record the run's stack record
 */
export function afterConflictCleared(record: StackBaseRecord): StackBaseRecord {
  const { conflict, ...kept } = record;
  return conflict === undefined ? record : { ...kept, sha: conflict.head };
}

/**
 * The feedback a round starts with when a merge of a stacked branch conflicted: a conflict line for each of the `urls`, then the blocker `record` and the files it conflicted in, named once. Files the repository declares generated
 * are to be regenerated by their command and not edited, and the round says so in one added line (it merges, takes either side, and runs the command, when every file is one). PURE.
 * @param urls the open pull requests of the run's repository, which the round's brief reads as a conflict to merge first
 * @param record the blocker's key and branch
 * @param given the files a merge conflicted in, and the files the repository declares generated
 * @param given.files the files a merge conflicted in
 * @param given.generated the files the repository declares generated
 */
export function conflictFeedback(urls: readonly string[], record: Pick<StackBaseRecord, "key" | "branch">, { files, generated = [] }: Conflict): string {
  const regenerate = regenerationWords(files, generated);
  return [...urls.map((url) => conflictLine(url, record.branch)), `Merging ${record.key}'s branch \`${record.branch}\` conflicted in ${files.join(", ")}.`, ...(regenerate === null ? [] : [regenerate])].join("\n");
}
