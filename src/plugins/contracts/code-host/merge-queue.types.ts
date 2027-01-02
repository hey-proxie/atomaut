/** Code host contract: merging pull requests. */

import type { UnqueuedRepository } from "../code-host-unqueued.types.ts";

/**
 * Whether a repository can merge a pull request by itself (contract 1.25): `autoMerge` is whether the repository allows auto-merge, and `armWorkflow` whether its default branch (`defaultBranch`) holds the arm workflow, `.github/workflows/auto-arm.yml`, that turns it on for a pull request. A repository that
 * lacks either has no merge flow: an approved pull request in it waits for a person. Only a pull request into the default branch goes through the merge queue, so the board calls no other stuck.
 * A PRIVATE repository on a plan with no rulesets has no merge queue either (contract 1.27): its flow is the merge bot, `mergeBot` being whether its default branch holds `.github/workflows/merge-bot.yml` (A11-291).
 */
export type MergeFlow = Readonly<{ autoMerge: boolean; armWorkflow: boolean; defaultBranch: string; private: boolean; mergeBot: boolean }>;

/** One job of a failed `merge_group` run (contract 1.21): its name, its first failing step (null when the host names none) and the address of its page, which names the log to read as a check's does. `unstarted` (5.14, OPTIONAL): it ended before its first own step, with the host's words for why (null: none). */
export type QueueFailureJob = Readonly<{ name: string; step: string | null; detailsUrl: string; unstarted?: Readonly<{ cause: string | null }> }>;

/** The failing `merge_group` run behind one removal (contract 1.21): its id and address, and every job of it that failed or timed out, and the job a run ended at its first failure was ended for, which GitHub lists as cancelled. */
export type QueueFailure = Readonly<{ runId: number; runUrl: string; jobs: readonly QueueFailureJob[] }>;

/**
 * What the board reads of a pull request that may be in a stack (contract 1.16). `stacked` is whether GitHub puts it in one; `base` and `defaultBranch` are where it merges into and the repository's default branch, so a base that is the default branch
 * is the bottom open member; `head` is its commit. `settled` is `merged` once it has, `queued` once it is in the merge queue or has auto-merge on, and null otherwise. `refusal` is the newest refusal of the stack merge the arm bot left on the pull request, with the head it was given at and
 * GitHub's reason, or null when it left none.
 */
export type StackMergeFacts = Readonly<{
  stacked: boolean; base: string; defaultBranch: string; head: string;
  settled: "merged" | "queued" | null;
  refusal: Readonly<{ head: string; reason: string }> | null;
}>;

/**
 * One act that settled a pull request that is in a stack (contract 4.11, HEY-23): `how` is `queued` (added to the merge queue), `auto-merge` (auto-merge turned on) or `merged`, and it is the EARLIEST of the pull request's three, so a person who queued a
 * pull request the queue later merged is the settler, not the merge's own actor. `actor` is the account that did it and `bot` whether that account is a bot (`actor.type` is `Bot`); `at` is when (ms), and `url` is the pull request's page.
 */
export type StackSettle = Readonly<{ number: number; url: string; how: "queued" | "auto-merge" | "merged"; actor: string; bot: boolean; at: number }>;

/** The pull request to hand to the arm bot (contract 1.16): its repository, `owner/name`, and its number. */
export type StackMergeRequest = Readonly<{ repo: string; number: number }>;

/** The labels {@link CodeHostMergeQueue.labelHoldReason} takes off and puts on (contract 5.22). */
export type HoldReasonChange = Readonly<{ put?: string; takeOff?: string }>;

/** How pull requests get merged: a repository's merge flow, stacks and the arm bot, and the merge queue. */
export interface CodeHostMergeQueue {
  /**
   * Whether `repository` (`owner/name`) allows auto-merge and has the arm workflow on its default branch (contract 1.25), or null for "could not ask": a repository the host cannot read and an answer it cannot read are both null. Null is never "it has no merge flow".
   * A host without it is read as one that cannot be asked: the board then gives the reason it can read from the pull request alone, and doctor says the repository could not be read.
   */
  readMergeFlow?(repository: string): Promise<MergeFlow | null>;
  /**
   * What the pull request at `url` is, as the stack merge sees it (contract 1.16), or null for "could not ask": an address that is no pull request of the host, and a pull request the host will not say are both null. Null is never "it is not in a stack".
   * A host without it is read as one the board asks the arm bot for nothing on.
   */
  stackMergeFactsOf?(url: string): Promise<StackMergeFacts | null>;
  /**
   * Asks the arm bot to merge the pull request (contract 1.16): the board never merges itself, so this starts the arm bot's own job, which re-reads everything with its own identity and trusts nothing the request says. REJECTS (4.0), with the host's own first line, when the request is refused. It is also how the board puts a pull request back in the merge queue after a removal that was not the change's (A11-295): the job arms a plain pull request with auto-merge, and does nothing for one that is not approved or is held.
   * @param request the stack merge the arm bot is asked to make
   */
  requestStackMerge?(request: StackMergeRequest): Promise<void>;
  /**
   * The pull requests of `repository` (`owner/name`) that are in a stack and were settled at or after `since` (ms), each as a {@link StackSettle} (contract 4.11), or null for "could not ask": a repository the host cannot read, a refused read, an answer it cannot
   * read and a list cut short at the host's page limit are all null. Null is never "none were settled". It READS ONLY: it never writes, dispatches or merges. A host without it is read as one that cannot be asked.
   */
  readStackSettles?(repository: string, since: number): Promise<readonly StackSettle[] | null>;
  /**
   * The failing `merge_group` run behind the removal from the merge group at commit `groupCommit` of the pull request at `url` (contract 1.21), or null for "could not ask": an address that is no pull request of the host, no run for that commit and a refused read are all null. Null is never "no job failed".
   * A host without it is read as one that cannot be asked, and the board then names the removal without the run's errors.
   */
  readQueueFailure?(url: string, groupCommit: string): Promise<QueueFailure | null>;
  /**
   * Puts the `hold:board` label on the pull request at `url` (`isOn`), or takes it off (contract 1.21), and answers whether the label is now as asked. REJECTS (4.0), with the host's own first line, when it could not ask or was refused. Taking off a label that is not there is done. A host without it cannot hold a pull request
   * from the arm bot, and the board then names the removals alone.
   */
  holdFromQueue?(url: string, isOn: boolean): Promise<boolean>;
  /**
   * Contract 5.22 (HEY-694): takes the label `change.takeOff` off the pull request at `url`, then puts `change.put` on it, making that label in its repository first, and answers whether the labels are now so. Each part of `change` is a label name or absent. It says why the board holds the pull request
   * and holds nothing itself. REJECTS as {@link holdFromQueue} does, and taking off a label that is not there is done. A host without it leaves the hold with no reason said.
   */
  labelHoldReason?(url: string, change: HoldReasonChange): Promise<boolean>;
  /**
   * Contract 5.6 (HEY-396): the head of the pull request at `url` that the merge group at `groupCommit` was built from, which may be older than its head now. Null for "could not ask", and for a group commit that does not say
   * (a squashed or rebased group has one parent).
   */
  readQueuedHead?(url: string, groupCommit: string): Promise<string | null>;
  /**
   * Contract 5.6 (HEY-396): the open pull requests of each of `repositories` that are approved, not in the merge queue, and either not armed or with no check run on their head, each repository answered on its own, in one call to the host whatever their number.
   * Null for "could not ask" at all; a repository that could not be read says so with `pulls: null`, never an empty list.
   */
  readApprovedUnqueued?(repositories: readonly string[]): Promise<readonly UnqueuedRepository[] | null>;
}
