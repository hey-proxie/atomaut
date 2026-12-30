// @ts-check
/**
 * A run stacked on another's branch: whether a merge of the moved blocker branch is due, the ref that keeps the stack's base commit, and the record and feedback a merge attempt leaves.
 * The merge itself is in `stack-rebase/merge-base-in.ts` and the record on disk in `stack-rebase/stack-base-file.ts`.
 */

import { withoutKeys } from "../../lib/values/without-keys.ts";
import { leftAlone } from "../board-view/pull-status-and-notes/pull-watch.ts";
import type { StackBaseRecord } from "../board-view/view-types-and-filters.ts";
import { regenerationWords } from "../generated-files/conflict-words.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { find } from "../queue/queue-entries-and-outcomes.ts";
import { conflictLine } from "../worker-files/worker-files.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import type { AfterMergeOptions, Conflict,RefUpdate } from "./stack-rebase.types.ts";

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
