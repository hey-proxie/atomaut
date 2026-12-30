// @ts-check
/**
 * The sweep of the finished runs' stacked pull requests: which runs are asked about, and the move of a base that merged.
 */

import type { RetargetRequest } from "../../../plugins/contracts/code-host/pull-writes.types.ts";
import { openPulls } from "../../board-view/view-types-and-filters.ts";
import { untilStop } from "../../pool/board-stop.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log } from "../../pool/pool-state.ts";
import { isFollowNote } from "../../pool-base-merge/pool-follow-below.ts";
import { findStacks, sayUnplaced } from "../../pool-base-merge/pool-found-stack.ts";
import { stackedBranchesOf } from "../../pool-base-merge/pool-restack-members.ts";
import { canMoveBase } from "../../pool-base-merge/pool-stack-base.ts";
import { joinRunning } from "../../pool-settle/pool-reads.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { readAnswered, readMissed } from "../../repeated-reads/board-reads.ts";
import { isStackMergeNote } from "../../stacked-pulls/stack-merge.ts";
import { isRestackNote } from "../../stacked-pulls/stack-restack.ts";
import type { Notes, RestackSayer } from "../pool-tracker.types.ts";
import { decideAndRecordNotes } from "./retarget-notes.ts";
import type { BaseSweepRequest, RestackPass } from "./retarget-stacked.types.ts";

/**
 * The stacked pull requests on the queue that need something said, asked on the server's own sweep (every `FEEDBACK_MS`), as `releaseReviewers` is (A11-106, A11-238). It is the one writer of a finished run's per-URL notes (`retargets`), so what it
 * records is one map: the stale bases first (`stack/stack-retarget.ts`: a stacked pull request whose base merged is moved to the default branch, over a finished run stacked on a blocker's branch, and only its open pull requests whose base is one of those
 * branches), then the stack merge of every other open pull request ({@link sweepStackMerges}). The default branch of each repository is read once per sweep. The note is recorded when it changes.
 * @param context the pool's context
 */
export function retargetStacked(context: PoolContext): Promise<void> {
  return joinRunning(RETARGETING, context, () => retargetEach(context));
}

const RETARGETING = new WeakMap<object, Promise<void>>();

/**
 * One pass of {@link retargetStacked}: every run on the queue, in turn.
 * @param context the pool's context
 */
async function retargetEach(context: PoolContext): Promise<void> {
  const defaults = new Map<string, string>();
  const sayCannotRestack = cannotRestackSayer();
  for (const listed of untilStop(context.store.get().entries)) await retargetEntry(context, listed, { defaults, sayCannotRestack });
}

/**
 * The log line that says, once for a pass, that the code host cannot restack a stacked pull request.
 * @returns the function that says it, which says it once only
 */
function cannotRestackSayer(): RestackSayer {
  let isSaid = false;
  return () => {
    if (!isSaid) log("the code host cannot update a branch or read a stack, so a stacked pull request is not brought up to date after the one below it merged");
    isSaid = true;
  };
}

/**
 * One run's share of a pass. Only a finished run is asked, or a step stacked on the open step before it (`canMoveBase`): the board shows its note on a finished run alone, and a run that is not finished is not written to here. Only a run stacked on a blocker's branch, or found on another run's branch (HEY-44), has a base the board moves; any other pull request's base is the worker's own, and is left as it is.
 * The sweep of the bases waited on GitHub without holding the loop (A11-282), and a person's Respond, Retry or Remove may have landed meanwhile: what follows is decided on the run as it is now, and not on a run that is no longer finished.
 * The sweep of the bases keeps the note of a pull request it cannot read, so it is handed only the notes it wrote: one the stack merge, the restack or the follow wrote is theirs to keep or clear.
 * @param context the pool's context
 * @param listed the run as the pass listed it
 * @param pass the state the pass shares
 * @param pass.defaults the default branch of each repository, read once per pass
 * @param pass.sayCannotRestack says once that the code host cannot restack
 */
async function retargetEntry(context: PoolContext, listed: Entry, pass: RestackPass): Promise<void> {
  if (!canMoveBase(listed)) return;
  const urls = openPulls(listed).map(({ url }) => url);
  if (urls.length === 0) return;
  const found = await findStacks(context, listed);
  sayUnplaced(context, listed.ticket.key, found.unplaced);
  const bases = await sweepBases(context, listed, { urls, members: found.members, defaults: pass.defaults });
  const entry = context.store.get().entries.find((each) => each.ticket.key === listed.ticket.key) ?? listed;
  if (entry.phase !== "finished") return;
  await decideAndRecordNotes(context, entry, { urls, found: found.members, bases, previous: listed.retargets ?? {}, sayCannotRestack: pass.sayCannotRestack });
}

/**
 * The bases of a run's stacked pull requests, swept by the code host. The sweep keeps the note of a pull request it cannot read, so it is handed only the notes it wrote: one the stack merge, the restack or the follow wrote is theirs to keep or clear.
 * @param context the pool's context
 * @param listed the run as the pass listed it
 * @param where the pull requests and the stacks found for the run
 * @param where.urls the run's open pull requests
 * @param where.members the stack members found for the run
 * @param where.defaults the default branch of each repository, read once per pass
 */
async function sweepBases(context: PoolContext, listed: Entry, { urls, members, defaults }: BaseSweepRequest): Promise<Notes> {
  const stacked = stackedBranchesOf(listed, members);
  const previous = listed.retargets ?? {};
  const baseNotesBefore = Object.fromEntries(Object.entries(previous).filter(([, note]) => !isStackMergeNote(note) && !isRestackNote(note) && !isFollowNote(note)));
  return stacked.size === 0 ? {} : await sweptBases(context, { urls, previous: baseNotesBefore, stacked, defaults, log });
}

/** The code host's sweep of the bases `request` names, with each pull request it could or could not read told to the rule of repeated reads of `context` (HEY-448). */
async function sweptBases(context: PoolContext, request: Omit<RetargetRequest, "onUnread">): Promise<Notes> {
  const unread = new Set<string>();
  const onUnread = (url: string, why: string): void => {
    unread.add(url);
    readMissed(context, { key: `base ${url}`, service: "github", words: `${url}: its base could not be checked, so the next sweep asks again (${why})`, undone: "the bases of stacked pull requests are not moved" });
  };
  const notes = await context.codeHost.sweepRetargets({ ...request, onUnread });
  for (const url of request.urls) if (!unread.has(url)) readAnswered(context, `base ${url}`);
  return notes;
}
