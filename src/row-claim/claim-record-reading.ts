/**
 * Reads what a row's comment thread and labels say about its claim: the branch and worktree a claim recorded, and the session holding it.
 */
import { REPO } from "../project/project-identity.ts";
import { claimedScopeOf } from "../claims/claim-scope.ts";
import { CLAIM_LABEL, STARTED_LABEL, CLAIM_RECORD_MARKER } from "../claims/claim-labels.ts";
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { rows } from "../plugins/rows.ts";
import { PluginActivationRefusal } from "../plugins/code-host-slot.ts";
import type { CodeHostRows } from "../plugins/contracts/code-host-rows.ts";
import { CLAIM_RECORD_BRANCH, CLAIM_RECORD_WORKTREE, CLAIM_RECORD_NOTHING, BRANCH_LABEL_PREFIX, WORKTREE_LABEL_PREFIX, claimGh } from "./claim-runners-and-vocabulary.ts";

/**
 * Pure: the branch and worktree a row records, preferring the claim comment and falling back to a `branch:` or `worktree:` label written before the comment existed.
 * The label is only ever read, and the fallback can go once no open row carries one: until then, dropping it would leave a stale worktree label unread and skip removing the directory it names.
 * @param given the row's labels and comments
 * @param given.labels the row's labels
 * @param given.comments the row's comment bodies, oldest first
 */
export function claimedObjects({ labels, comments }: { labels: string[]; comments: string[]; }): { branch: string | null; worktree: string | null; } {
  const fromComment = claimRecordFrom(comments);
  if (fromComment.recorded) {
    return { branch: fromComment.branch, worktree: fromComment.worktree, ...(fromComment.nothing ? { nothing: true } : {}) };
  }
  const labelled = claimStatus(labels);
  return { branch: labelled.branch, worktree: labelled.worktree };
}

/**
 * Pure: does this label set say the row is claimed, by whom, and has work actually started?
 * A claim can be recorded before its session is, so an empty `sessions` list is still a claim, not an unclaimed row.
 * `started` is a third, independent bit: `in-progress` alone is dispatched but not begun, and that state is what this function exists to make visible.
 * `branch` is `null` when no branch is recorded, a real state for a row dispatched but not started; only the first such label is read, since two would mean two claims wrote branches without one being declined first.
 * `worktree` is recorded beside `branch` so `declineRow` knows which directory to remove, without guessing a path.
 * @param labels the row's label names
 */
export function claimStatus(labels: string[]): { claimed: boolean; started: boolean; sessions: string[]; branch: string | null; worktree: string | null; } {
  const branchLabel = labels.find((label) => label.startsWith(BRANCH_LABEL_PREFIX));
  const worktreeLabel = labels.find((label) => label.startsWith(WORKTREE_LABEL_PREFIX));
  return {
    claimed: labels.includes(CLAIM_LABEL),
    started: labels.includes(STARTED_LABEL),
    sessions: labels.filter((label) => label.startsWith(SESSION_PREFIX)).map((label) => label.slice(SESSION_PREFIX.length)),
    branch: branchLabel ? branchLabel.slice(BRANCH_LABEL_PREFIX.length) : null,
    worktree: worktreeLabel ? worktreeLabel.slice(WORKTREE_LABEL_PREFIX.length) : null,
  };
}

/**
 * Pure: the branch and worktree the newest claim-record comment names, or nulls when none does.
 * Newest wins, and only comments carrying the marker are read: a row can be claimed, released and claimed again, and each of those appended its own record.
 * @param comments comment bodies, oldest first, as the REST comments list returns them
 * @returns the branch, the worktree and whether a record was found; `nothing` is present only for a nothing-claim, and `scope` is `null` for no record, a release, or a claim written before the line existed
 */
export function claimRecordFrom(comments: string[]): { branch: string | null; worktree: string | null; recorded: boolean; scope: string | null; nothing?: true; } {
  const records = comments.filter((c) => c.includes(CLAIM_RECORD_MARKER));
  const newest = records.at(-1);
  if (newest === undefined) return { branch: null, worktree: null, recorded: false, scope: null };
  const read = (key: string) => {
    const match = new RegExp(`^${key}\\s*(.+)$`, "m").exec(newest);
    return match ? match[1].trim() : null;
  };
  return { branch: read(CLAIM_RECORD_BRANCH), worktree: read(CLAIM_RECORD_WORKTREE), recorded: true, scope: claimedScopeOf(comments),
    ...(read(CLAIM_RECORD_NOTHING) === null ? {} : { nothing: true }) };
}

/**
 * The row's comment bodies, oldest first: the thread `claimRecordFrom` reads the recorded branch and worktree out of.
 * It throws rather than returning null on a failed read, because `declineRow` decides which directory to remove from this: a read that silently became "no worktree recorded" would skip the removal and report a clean decline.
 * REST rather than GraphQL, since an exhausted GraphQL pool refuses; the last 100 comments are kept, as GraphQL gave them.
 * @param issueNumber the row's number
 * @param deps the tracker to read
 * @param deps.repo the tracker the row lives in, the first one by default
 */
export function fetchClaimComments(issueNumber: number, { repo = REPO }: { repo?: string; } = {}): string[] {
  const read = readComments(issueNumber, repo);
  if ("unreadable" in read) throw new Error(read.unreadable);
  return read.comments;
}

function readComments(issueNumber: number, repo: string): ReturnType<CodeHostRows["readRestComments"]> {
  try {
    return rows().readRestComments({ repo, number: issueNumber, run: claimGh });
  } catch (cause) {
    if (cause instanceof PluginActivationRefusal) throw cause;
    throw new Error(`row-claim: could not read issue #${issueNumber}'s comments from ${repo} -- refusing `
      + `to guess what branch or worktree its claim recorded${ghSaid(cause)}. ${(cause as Error).message}`,
    { cause });
  }
}

/**
 * The first line of `gh`'s stderr, as a parenthetical for a refusal's first line, or empty when `gh` said nothing. `recordClaimRefusal` keeps only the first line of a refusal, so without this a rate limit, a missing issue and a 401 would all read alike.
 * A rate limit names its pool, so every refusal of one exhausted pool reads as one cause on the ledger line.
 * @param cause the error a failed `gh` call threw
 * @returns ` (gh said: …)`, or ""
 */
export function ghSaid(cause: unknown): string {
  const stderr = String((cause as { stderr?: unknown })?.stderr ?? "");
  const line = stderr.split("\n").map((text) => text.trim()).find((text) => text !== "");
  if (line === undefined) return "";
  const pool = /rate limit/i.test(line) ? "api-pool-exhausted; " : "";
  return ` (${pool}gh said: ${line.slice(0, 200)})`;
}

/**
 * Every branch a claim record names, oldest first. A release names none, so every record is read, not only the newest: a row claimed, released and claimed again names its first branch only in the first record.
 * @param comments comment bodies, oldest first
 * @returns the branch names, oldest first
 */
export function claimedBranchesOf(comments: string[]): string[] {
  const key = new RegExp(`^${CLAIM_RECORD_BRANCH}\\s*(.+)$`, "m");
  return comments.filter((c) => c.includes(CLAIM_RECORD_MARKER)).flatMap((record) => {
    const match = key.exec(record);
    return match ? [match[1].trim()] : [];
  });
}

/**
 * The session the newest claim-record comment was written by, or `null` for no record and for a release, which names who released it and claims nothing.
 * @param comments comment bodies, oldest first
 */
export function claimRecordSession(comments: string[]): string | null {
  const newest = comments.filter((c) => c.includes(CLAIM_RECORD_MARKER)).at(-1);
  if (newest === undefined) return null;
  const match = /\*\*Claim record\*\* -- claimed by `([^`]+)`/.exec(newest);
  return match ? match[1] : null;
}
