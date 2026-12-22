import {
  CONCLUDED, RESULT_KINDS, RUN_STATUSES, hasPlan, openPulls, type RunStatus, type ViewBlocker,
  type ViewEntry, type ViewTicket,
} from "./view-types-and-filters.ts";
import { waitsOnlyOnReview } from "./pull-readiness.ts";
import { overlapWait } from "./overlap-hold.ts";
import { holdsNote, reservationNote, reservedBy } from "./overlap-reserve.ts";
import { pushStepWait, stackDepthWait } from "./chained-step.ts";
import { isStoppedFor, neverFinishes, repoOf, sequencedBlockers, stackBlockersOf, ticketWaitEnded, waitEndsIn } from "./waits-on.ts";
import { DEFAULT_PUBLISH_WHEN, type PublishWhen } from "./publish-when.ts";
import { blockersFailureNote, retryTime } from "../queue/start-reads.ts";
import { crashedWait, isCrashedBlocker, isParked, liveRunOf } from "./crashed-blockers.ts";
import { WAITS_ON_REVIEW, buildableBase, finishedTrackerStatus, hasNothingToSay, hasUnread, isBroken, liveWord, outcomeStatus, overlapNote, partialMergeOf, partialWord, pullsMerged, respondOffered, stackBaseOf, startWaits, terminalLink, waitsToMerge } from "./pull-status-notes-reading.ts";
import type { StackBase } from "./pull-status-notes-reading.ts";
export { WAITS_ON_REVIEW, overrideNote, queueLabel, releasedNote, repoLabel, repoOfPull, retargetNote, stackBaseOf, stackNote, terminalLink, verdictNote, workingNote } from "./pull-status-notes-reading.ts";
export type { StackBase } from "./pull-status-notes-reading.ts";

/** Whether a blocker is done: the tracker completed it, or its run on the queue is Completed. */
function isDone(blocker: ViewBlocker, entries: readonly ViewEntry[]): boolean {
  if (blocker.state === "completed") return true;
  const run = entries.find((e) => e.ticket.key === blocker.key);
  return run !== undefined && run.phase === "finished" && runStatus(run) === "completed";
}

/** The repository a run is planned for (`repoOf` in `view-types-and-filters.ts`, which the overlap hold reads too). */
export { repoOf };

/**
 * The blockers a run starts on top of rather than waits for. A blocker not yet done is one the run can stack on in its repository ({@link stackBaseOf}):
 * the run branches from the blocker's branch, and its pull request, when it opens one, is based on the blocker's branch. A run with no repository
 * stacks on nothing, and a finished run is stacked on nothing any more.
 */
export function stackedOn(entry: ViewEntry, entries: readonly ViewEntry[]): StackBase[] {
  if (entry.phase === "finished") return [];
  return stackBlockersOf(entry, entries).flatMap((blocker) => {
    const base = isDoneFor(entry, blocker, entries) ? null : stackBaseOf(entry, blocker, entries);
    return base === null ? [] : [base];
  });
}

/**
 * Whether a blocker is done for a run: the tracker completed it, canceled it or marked it a duplicate ({@link waitEndsIn}: the last two will never finish, A11-497), else nothing holds it ({@link holdReason}) and either its
 * run on the queue is Completed ({@link isDone}) or its pull requests have merged ({@link pullsMerged}), whatever its ticket's state says.
 */
function isDoneFor(entry: ViewEntry, blocker: ViewBlocker, entries: readonly ViewEntry[]): boolean {
  if (waitEndsIn(blocker.state)) return true;
  return holdReason(entry, blocker, entries) === null && (isDone(blocker, entries) || pullsMerged(blocker));
}

/**
 * What the board says about a queued run held back, or null when none holds it: until its blockers merge, such as "Waits for NBF-1 to merge"; why it
 * cannot stack on one, such as "Waits for NBF-1 to push its branch"; or for a path another run holds, such as "Waits on NBF-1 #12: both touch pool.ts".
 */
export function waitNote(entry: ViewEntry, entries: readonly ViewEntry[]): string | null {
  const plan = entry.pathsFailure === undefined ? [] : [`Waits: its plan could not be downloaded (${entry.pathsFailure}); the board asks again ${entry.pathsRetryAt === undefined ? "on every pass" : `at ${retryTime(entry.pathsRetryAt)}`}`];
  // Blockers the tracker could not give, with when the board asks again (A11-364): only this run waits on them.
  const unread = blockersFailureNote(entry);
  if (unread !== null) plan.push(`Waits: ${unread}`);
  plan.push(...startWaits(entry));
  if (entry.repoHold !== undefined) plan.push(entry.repoHold.reason);
  if (entry.ciHold !== undefined && entry.ciHold.released !== true) plan.push(entry.ciHold.reason);
  const waits = waitsOn(entry, entries);
  // A blocker whose run crashed is no wait to merge: it is said as it is, never as a plain wait (A11-399).
  const crashed = waits.filter((blocker) => isCrashedBlocker(entry, blocker, entries)).map((blocker) => crashedWait(blocker.key));
  const merging = waits.filter((blocker) => waitsToMerge(entry, blocker) && !isCrashedBlocker(entry, blocker, entries)).map((blocker) => {
    const held = holdReason(entry, blocker, entries);
    return held === null ? blocker.key : `${blocker.key} (${held})`;
  });
  if (merging.length > 0) return [...plan, `Waits for ${merging.join(", ")} to merge`, ...crashed].join("; ");
  const reasons = [...plan, ...waits.map((blocker) => blockerWait(entry, blocker, entries))];
  const overlap = overlapWait(entry, entries);
  const reservation = overlap === null ? reservedBy(entry, entries) : null;
  if (overlap !== null) reasons.push(overlapNote(overlap));
  if (reservation !== null) reasons.push(reservationNote(reservation));
  const holding = holdsNote(entry);
  if (holding !== null && reasons.length > 0) reasons.push(holding);
  return reasons.length === 0 ? null : reasons.join("; ");
}

/**
 * Why a blocker that is not done holds a run, as a card says it in brackets after the blocker's key, or null when nothing here holds it (A11-206). In this order: a live run holds, whatever its pull requests did so far ({@link liveRunOf});
 * a merged pull request that declared itself partial holds ({@link partialMergeOf}); a blocker whose run on the board is Completed holds nothing; and a blocker whose pull requests have merged ({@link pullsMerged}) holds while
 * a body is unread, since it may say `Partial:`. A canceled or duplicate blocker holds nothing: it will never finish (A11-497). The tracker's own word is checked before this. PURE.
 */
function holdReason(entry: ViewEntry, blocker: ViewBlocker, entries: readonly ViewEntry[]): string | null {
  if (neverFinishes(blocker.state)) return null;
  const live = liveRunOf(blocker.key, entries);
  if (live !== null) return liveWord(live);
  const remains = partialMergeOf(entry, blocker, entries);
  if (remains !== null) return partialWord(remains);
  if (isDone(blocker, entries) || !pullsMerged(blocker)) return null;
  return hasUnread(entry, blocker) ? "its merged pull requests are not read yet" : null;
}

/**
 * Why a run waits for one blocker it cannot stack on, as {@link waitNote} says it: a blocker that holds for its live run, its partial merge or an unread body says which,
 * such as "Waits for NBF-1 (running)" (A11-206). A blocker whose pull requests merged and are all read holds nothing ({@link isDoneFor}). PURE.
 */
function blockerWait(entry: ViewEntry, blocker: ViewBlocker, entries: readonly ViewEntry[]): string {
  if (isStoppedFor(entry, blocker)) return `Waits for ${blocker.key} to be done: its worker waits on it`;
  if (isCrashedBlocker(entry, blocker, entries)) return crashedWait(blocker.key);
  const chained = buildableBase(entry, blocker, entries) === null ? pushStepWait(blocker, entries) : stackDepthWait(blocker, entries);
  if (chained !== null) return chained;
  const held = holdReason(entry, blocker, entries);
  if (held !== null) return `Waits for ${blocker.key} (${held})`;
  if (repoOf(entry) === null) return `Waits for ${blocker.key}: no repository is planned for this ticket, so it cannot stack`;
  return `Waits for ${blocker.key} to push its branch`;
}

/**
 * The blockers still holding a queued run back, given every run on the queue. A blocker lets go once the tracker completes it, or, when it is on
 * the queue itself, once its run is completed, which its pull requests merging is enough for. Any blocker also lets go once its pull requests have
 * merged ({@link pullsMerged}), whatever state its ticket is in: a ticket whose pull request said `Refs` stays In Progress after the merge (A11-154).
 * That lets go only a blocker nothing more is coming from ({@link holdReason}): one with a live run holds, whatever its pull requests so far did, and so does one whose merged pull request
 * declared itself partial (A11-206). A canceled or duplicate blocker lets go at once: it will never finish, so nothing it promised is worth waiting for, and the card says so ({@link releasedNote}, A11-497). Waiting is not on order: an unblocked run queued later starts first. A blocker the run can
 * be stacked on ({@link stackedOn}) does not hold it back. A run the board stopped for a wait on other tickets is held by each of them until the tracker reads it completed, canceled or a duplicate, whether or not the tracker lists
 * it as a blocker yet, and is never stacked on it ({@link blockersOf}, {@link ticketWaitEnded}, A11-272). A review round on a pull request that is open waits on none of its ticket's other blockers: the pull request exists, and
 * what the round answers (a review, a conflict, a removal from the merge queue) does not need them finished (A11-298, {@link sequencedBlockers}).
 */
export function waitsOn(entry: ViewEntry, entries: readonly ViewEntry[]): ViewBlocker[] {
  // The planner's round for a wait cycle waits on nothing: it is there to decide which blocker its ticket's run stops waiting on, so its blockers add no wait and no cycle edge (A11-497).
  if (entry.cycleRound !== undefined) return [];
  return sequencedBlockers(entry).filter((blocker) => (isStoppedFor(entry, blocker) ? !ticketWaitEnded(blocker.state) : !isBroken(entry, blocker) && !isDoneFor(entry, blocker, entries) && stackBaseOf(entry, blocker, entries) === null));
}

/** Whether the board left a note on the run that asks a person without changing its work: a reviewer herdr refused twice to start (A11-241), or a pull request approved and green that nothing merges (A11-291). */
export const hasBoardNote = (entry: ViewEntry): boolean => entry.reviewerRefused !== undefined || entry.mergeNote !== undefined;

/** The commit a stack note names: its first seven characters, as git's own short form does. PURE. */
const short = (sha: string): string => sha.slice(0, 7);

/** How many file names a conflict note names before it counts the rest. */
const CONFLICT_NOTE_FILES = 3;

/** The file names a conflict is in, as the board shows them: the first few, then how many more there are. PURE. */
const conflictFiles = (files: readonly string[]): string => {
  const names = files.map((file) => file.slice(file.lastIndexOf("/") + 1));
  const shown = names.slice(0, CONFLICT_NOTE_FILES);
  return names.length <= CONFLICT_NOTE_FILES ? shown.join(", ") : `${shown.join(", ")} and ${names.length - CONFLICT_NOTE_FILES} more`;
};

/**
 * The line the board shows for a run stacked on a blocker's branch that atomaut keeps current (A11-116, A11-150), or null when there is nothing to say:
 * that a merge of the blocker's branch conflicted and the worker is resolving it, such as "Resolving a conflict with NBF-1 in pool.ts"; that the board's rounds
 * ran out before it was resolved; that the blocker's branch moved and it is merged in when the worker stops; or that it was merged in by atomaut, such as
 * "Merged NBF-1 into the branch by atomaut (abc1234 → def5678)". The run's status does not change for it. PURE.
 */
export function rebaseNote(entry: ViewEntry): string | null {
  const base = entry.stackBase;
  if (base === undefined) return null;
  if (base.conflict !== undefined) {
    if (base.conflict.capped === undefined) return `Resolving a conflict with ${base.key} in ${conflictFiles(base.conflict.files)}`;
    // Said only while the run is handed back: that is when Respond to review starts another round. A parked run at the cap has none to start.
    return entry.handedBack === undefined ? null
      : `The board's ${base.conflict.capped} rounds are used up before the merge with ${base.key} was resolved: Respond to review starts another`;
  }
  if (base.seen !== undefined && entry.phase !== "finished") return `Will have ${base.key} merged in when the worker stops`;
  const merged = base.merged ?? base.rebased;
  if (merged !== undefined && merged.to === base.sha) return `Merged ${base.key} into the branch by atomaut (${short(merged.from)} → ${short(merged.to)})`;
  return null;
}

/** How many runs have each status, as the board shows them. */
export function statusCounts(entries: readonly ViewEntry[], publish?: ViewPublish): Map<RunStatus, number> {
  const counts = new Map<RunStatus, number>(RUN_STATUSES.map(({ status }) => [status, 0]));
  for (const status of entries.map((entry) => shownStatus(entry, publish, entries))) counts.set(status, (counts.get(status) ?? 0) + 1);
  return counts;
}

/**
 * The status the board shows for a run: its {@link runStatus}, except that a run Ready to merge, or Awaiting review out of draft (which a machine that publishes before review posts), is Publishing while the board's `publish` run is
 * posting it. The pool, and what a run offers or is watched for, go by `workStatus`, which still calls that run what it was.
 */
export function shownStatus(entry: ViewEntry, publish: ViewPublish | undefined, entries: readonly ViewEntry[] = []): RunStatus {
  const status = runStatus(entry, entries);
  const publishing = (status === "ready-to-merge" || awaitsReviewOutOfDraft(entry, status)) && isBeingPublished(entry, publish);
  return publishing ? "publishing" : status;
}

/**
 * What the board shows of a run's status: {@link workStatus}, except that a run waiting on a review or a merge whose reviewer herdr refused twice to start (`reviewerRefused`, A11-241) reads Needs you, since the board retries on
 * every sweep and only a person can mend what herdr says; so does one with a pull request approved and green that nothing has merged for an hour, or that installs a repository's first merge flow (`mergeNote`, A11-291). It is a NOTE on the run and not a change of its work: whether the board watches the run, offers Approve or Publish, or resumes its worker is decided by
 * `workStatus`, so a refused reviewer does not stop the board answering feedback on the pull request. A run that stopped on a block the reviewer is looking at again (`rereviewing`, HEY-277) reads Awaiting review: a person owes nothing until that review ends.
 */
export function runStatus(entry: ViewEntry, entries: readonly ViewEntry[] = []): RunStatus {
  const status = workStatus(entry, entries);
  if (status === "needs-you" && entry.rereviewing !== undefined) return "awaiting-review";
  return entry.phase === "finished" && hasBoardNote(entry) && WAITS_ON_REVIEW.has(status) ? "needs-you" : status;
}

/** The runs a filter shows (every run for `null`), the most recently active first, as GitHub lists its runs. */
export function runsShown<T extends ViewEntry>(entries: readonly T[], filter: RunStatus | null, publish?: ViewPublish): T[] {
  const latest = (entry: ViewEntry) => entry.finishedAt ?? entry.startedAt ?? entry.queuedAt ?? 0;
  return entries.filter((entry) => filter === null || shownStatus(entry, publish, entries) === filter).sort((a, b) => latest(b) - latest(a));
}

/** A parked run ({@link isParked}, defined with the runs a blocker's ticket may still have at work). */
export { isParked };

/** A talk session that holds its pane: its agent is starting or running in it, or waits there for the person (parked). A queued one holds none yet (A11-171). */
const isTalking = (entry: ViewEntry): boolean => entry.talk === true && entry.phase !== "queued" && (entry.phase !== "finished" || isParked(entry));

/** What a person can do to a run from the board: a verb the board sends to one queued run, `POST /api/queue/<key>/<verb>`. */
export type RunAction = "remove" | "stop" | "retry" | "close" | "approve" | "respond" | "talk" | "dismiss" | "apply-edit" | "discard-edit" | "start-anyway";

/** Why a person presses Start anyway, shown as its tooltip: the run starts beside the run that holds a path it shares, and the two may conflict on it. */
export const START_ANYWAY_TITLE = "Start this run now, beside the run that holds a path it shares: the two may conflict on that path";

/**
 * Whether a queued run may be started anyway: it is Blocked on an overlap with a run that holds a path it shares, or on the reservation of an older run that touches them, and on no ticket that blocks it, nor
 * on its plan's download (a plan that could not be read). PURE.
 */
const startAnywayOffered = (entry: ViewEntry, entries: readonly ViewEntry[]): boolean =>
  entry.phase === "queued" && unblockedByTicket(entry, entries) && heldOnFiles(entry, entries);

/** Whether the run `entry` is held on files: by an overlap with a run that holds them, or by the reservation of an older run (A11-556). `entries` is the queue. PURE. */
const heldOnFiles = (entry: ViewEntry, entries: readonly ViewEntry[]): boolean => overlapWait(entry, entries) !== null || reservedBy(entry, entries) !== null;

/** Whether a queued run waits on no ticket that blocks it, its plan could be read, no session holds it back, and its repository is not held (HEY-109), so an overlap alone may hold it. PURE. */
const unblockedByTicket = (entry: ViewEntry, entries: readonly ViewEntry[]): boolean =>
  entry.pathsFailure === undefined && blockersFailureNote(entry) === null && entry.sessionWait === undefined && entry.repoHold === undefined && waitsOn(entry, entries).length === 0;

/** Whether a queued run is held back: by a ticket that blocks it, by a path another run holds, by a plan that could not be downloaded, or by a held repository (HEY-109). PURE. */
const queuedHeld = (entry: ViewEntry, entries: readonly ViewEntry[]): boolean =>
  !unblockedByTicket(entry, entries) || heldOnFiles(entry, entries);

/** Why a person presses Approve, shown as its tooltip: the drafts are reviewed. */
export const APPROVE_TITLE = "Drafts reviewed and approved: mark the pull requests ready, then see them through their checks and review";

/** Why a person presses Respond to review, shown as its tooltip: the pull requests are open, and have feedback to answer. */
export const RESPOND_TITLE = "Answer the feedback on these pull requests now: their reviews, comments and failing checks";

/** Why a person presses Dismiss, shown as its tooltip: only the board's record goes. */
export const DISMISS_TITLE = "Take this run off the board, closing its workspace if it is open. The ticket, its branch and its pull requests are left as they are";

/** Why a person presses Dismiss on a run with a proposed edit, shown as its tooltip: the proposal goes with the run (A11-91). */
export const DISMISS_EDIT_TITLE = `${DISMISS_TITLE}. Its proposed edit to the ticket's text is dropped too`;

/** Why a person presses Apply edit, shown as its tooltip: the worker's proposed title and description are written to the ticket. */
export const APPLY_EDIT_TITLE = "Write the worker's proposed title and description to the ticket. Refused when the ticket has changed since the worker proposed them";

/** Why a person presses Discard edit, shown as its tooltip: the proposal is dropped and the ticket is left as it is. */
export const DISCARD_EDIT_TITLE = "Drop the worker's proposed edit. The ticket is left as it is";

/** Whether a finished run holds a worker's proposed edit to its ticket's text, which a person has not applied or discarded (A11-91). */
export const hasEdit = (entry: ViewEntry): boolean => entry.outcome?.edit !== undefined;

/**
 * The actions a run offers. A queued run can be removed, or started anyway when it is Blocked on an overlap ({@link startAnywayOffered}), and a live one stopped. A finished run that kept its workspace (parked) can be closed,
 * and only once it is closed can it be retried. Pull requests are results, and are not retried, and nor is a run that concluded with nothing more
 * to do ({@link CONCLUDED}). Drafts awaiting review offer Approve, which marks them ready. Every other finished run with a pull request still open, that
 * its tracker has not completed or canceled and whose pull requests have not all merged or closed, offers Respond to review, which answers their feedback now:
 * whatever its outcome was, and a parked one too, whose workspace Respond closes first (A11-154). EVERY FINISHED RUN OFFERS DISMISS, last, a parked one
 * too, so no run stays on the board for ever: it takes the run off the board and closes its workspace if one is open. A run the publish run under
 * way is posting is the exception: `queue.ts`'s `dismiss` keeps it until it has posted, so it is not offered there either.
 */
export function runActions(entry: ViewEntry, publish?: ViewPublish, entries: readonly ViewEntry[] = []): RunAction[] {
  if (entry.phase === "queued") return startAnywayOffered(entry, entries) ? ["start-anyway", "remove"] : ["remove"];
  // A talk session offers Talk while it holds its pane: the press finds that pane again rather than opening another (A11-171).
  if (entry.phase !== "finished") return isTalking(entry) ? ["talk", "stop"] : ["stop"];
  return finishedActions(entry, publish);
}

/**
 * The actions a finished run offers: dismiss unless the publish run is posting it, edit when it has one, respond and talk as its status and outcome
 * allow -- a parked run closes first and a draft awaiting review approves first, and retry stays while the run has something to say (A11-154, A11-171).
 * `entry` is the finished run and `publish` what the publish run is posting.
 */
function finishedActions(entry: ViewEntry, publish: ViewPublish | undefined): RunAction[] {
  const dismiss: RunAction[] = isBeingPublished(entry, publish) ? [] : ["dismiss"];
  const edit: RunAction[] = hasEdit(entry) ? ["apply-edit", "discard-edit"] : [];
  const status = workStatus(entry);
  const kind = entry.outcome?.kind;
  const respond: RunAction[] = respondOffered(entry, status) ? ["respond"] : [];
  if (isParked(entry)) return [...(isTalking(entry) ? ["talk" as const] : []), "close", ...respond, ...edit, ...dismiss];
  // A session is worth opening for any run that ended with something to say, and for none that concluded or whose pull requests all merged.
  const talk: RunAction[] = hasNothingToSay(kind, status) ? [] : ["talk"];
  if (status === "awaiting-review" && kind === "draft-pr") return ["approve", ...talk, ...edit, ...dismiss];
  const done = kind === undefined || RESULT_KINDS.has(kind) || CONCLUDED.has(kind) || status === "completed";
  return [...respond, ...(done ? [] : ["retry" as const]), ...talk, ...edit, ...dismiss];
}

/**
 * A run's status. A queued run is blocked while a ticket that blocks it is not done, and cannot be stacked on (`entries` is the whole queue, for {@link waitsOn}),
 * or while it waits on a path another run holds ({@link overlapWait}), or while its plan cannot be downloaded (`pathsFailure`). The
 * tracker's word wins once the run has finished: a ticket it completed is done and one it canceled is cancelled, whatever the run ended in. Then
 * its pull requests, whatever the outcome was: Linear completes a ticket on a merge only where its team's workflow says so, so a run whose pull requests
 * merged is done even while its ticket is still in progress (A11-153), unless its worker declared them partial: then the ticket is not done, and the run needs a person where
 * the board did not queue the next step (A11-168), except between passes of a repeating step, when it is Waiting ({@link awaitsNextPass}). A ticket the tracker completed while the run's work was partial needs a person too, ahead of the tracker's word, unless a person completed it
 * ({@link completedEarly}, A11-178). Before either, the outcome decides, except that a `needs-human` run whose pull request
 * was answered or approved is awaiting its review, not asking ({@link pullAnswer}). It never answers Publishing: that is {@link shownStatus}'s. Ignores `reviewerRefused`: that is {@link runStatus}'s note.
 */
export function workStatus(entry: ViewEntry, entries: readonly ViewEntry[] = []): RunStatus {
  const unfinished = unFinishedStatus(entry, entries);
  if (unfinished !== null) return unfinished;
  const tracker = finishedTrackerStatus(entry);
  if (tracker !== null) return tracker;
  const parked = parkedStatus(entry);
  if (parked !== null) return parked;
  return outcomeStatus(entry);
}

/**
 * The status of a run that has not finished, or null once it has: queued is held or blocked, and one parked on an allowance, a login hold, a wait, a
 * talk, a plan or a review reads as that, never In progress. `entry` is the run and `entries` the board's runs, for a queued ticket's holder.
 */
function unFinishedStatus(entry: ViewEntry, entries: readonly ViewEntry[]): RunStatus | null {
  if (entry.phase === "queued") return queuedHeld(entry, entries) ? "blocked" : "queued";
  // A talk session is Talking, never Planning, though it carries its planning run's `plan` (A11-171). One whose agent is blocked on a person still needs them.
  // A run parked on a wait its worker declared, or on background work, is Waiting and never In progress: nothing is at work in it (A11-272). A stalled note carries no `waiting`, so it stays In progress, flagged.
  // A run whose worker is out of Claude allowance is Waiting, never Needs you nor In progress: it waits for the reset, and nothing is asked of a person (A11-434).
  if (entry.phase !== "finished" && entry.allowance !== undefined) return "waiting";
  if (entry.phase !== "finished" && entry.loginHeld !== undefined) return "waiting";
  if (entry.phase !== "finished") return entry.waiting ? "needs-you" : isTalking(entry) ? "talking" : entry.working?.waiting === true ? "waiting" : entry.plan ? "planning" : entry.review ? "reviewing" : "working";
  return null;
}

/**
 * The status a finished run parked on a person reads as, or null while it is parked on none: a talk session still holding its pane, a ticket the planner
 * waits on, or a run the board handed back (A11-171, A11-343, A11-154). `entry` is the finished run.
 */
function parkedStatus(entry: ViewEntry): RunStatus | null {
  // A parked talk session waiting for the person in its terminal: settled runs are not Talking, whatever pane they still hold (A11-171).
  if (isTalking(entry)) return "talking";
  // The planner marked the run as waiting on another ticket (A11-343): nothing is asked of a person, and a round starts when that ticket's pull request merges.
  if (entry.waitingOnTicket !== undefined) return "waiting";
  // The board stopped answering a run's red checks or feedback on its own and handed it to a person, whatever the run ended on (A11-154): Respond starts again.
  if (entry.handedBack !== undefined) return "needs-you";
  return null;
}

/**
 * Whether the board resumes a run's worker when one of its pull requests conflicts with its base (A11-89): a run {@link isWatched} is, and so is a
 * finished run with a pull request still open that is not a result, concluded or stopped. That is a run parked on a question (`needs-human`), one
 * that ended with no outcome or crashed, or one that handed its ticket back: the worker can clear a conflict itself, so the board does not wait on a
 * person. A run the tracker completed or canceled is left alone, and so is one whose pull requests all merged or closed.
 */
export function resumesOnConflict(entry: ViewEntry): boolean {
  // A run the planner marked as waiting on a ticket gets its round when that ticket's pull request merges, not from the feedback it waits out (A11-343).
  if (entry.waitingOnTicket !== undefined) return false;
  if (isWatched(entry)) return true;
  const kind = entry.outcome?.kind ?? "";
  const status = workStatus(entry);
  return entry.phase === "finished" && openPulls(entry).length > 0 && !RESULT_KINDS.has(kind) && !CONCLUDED.has(kind) && kind !== "stopped"
    && status !== "completed" && status !== "cancelled";
}

/**
 * Whether the board watches a run's pull requests for new feedback: it is Ready to merge or Published, a reviewed run still waiting on its review or its checks (A11-179: it is read again until
 * it merges, or it could never become ready), or a ready-pr run waiting for review (opened ready on a machine with `tickets.drafts: false`, with no Approve to come). It holds no workspace, and has a
 * pull request still open. Merged or closed pull requests are never watched.
 */
export function isWatched(entry: ViewEntry): boolean {
  const status = workStatus(entry);
  const waitingReady = (status === "awaiting-review" || status === "not-merging") && (entry.outcome?.kind === "ready-pr" || entry.outcome?.kind === "reviewed");
  return (status === "ready-to-merge" || status === "published" || waitingReady) && !isParked(entry) && openPulls(entry).length > 0;
}

/** Whether the tracker settled the run's ticket: completed, canceled or marked a duplicate. A ticket it completed while a later step is open still reads Needs you ({@link completedEarly}), so the status alone does not say it. */
const trackerSettled = (entry: ViewEntry): boolean => ["completed", "canceled", "duplicate"].includes(entry.trackerState ?? "");

/**
 * Whether the board brings a finished run's open pull requests up to date with their base (A11-293, {@link mergeBaseInto} in `pool-base-merge.ts`): every finished run with a pull request still open, whatever its status, Needs you included, since a
 * conflict rots just as well on a run waiting for a person. The runs {@link leftAlone} names are not, as {@link resumesOnConflict} leaves them. Whether a worker is woken for the conflict is that function's.
 */
export function mergesBase(entry: ViewEntry): boolean {
  return entry.phase === "finished" && openPulls(entry).length > 0 && !leftAlone(entry);
}

/**
 * Whether the board writes nothing into the branch of the run `entry` any more: the run concluded with nothing more to do, a person stopped it, or the tracker settled its ticket. PURE.
 */
export function leftAlone(entry: ViewEntry): boolean {
  const kind = entry.outcome?.kind ?? "";
  return CONCLUDED.has(kind) || kind === "stopped" || trackerSettled(entry);
}

/** The fields of the board's publish run that the page reads: its workspace and pane are set once it runs, and dropped when it ends. */
export type ViewPublish = Readonly<{ keys: readonly string[]; phase: string; failure?: string; workspace?: string; pane?: string }>;

/** Whether the publish run is still to finish: queued, starting or running. */
export const isPublishing = (publish: ViewPublish | undefined): boolean => publish !== undefined && publish.phase !== "finished";

/** Whether the publish run still to finish is the one posting this run's pull requests. */
export const isBeingPublished = (entry: ViewEntry, publish: ViewPublish | undefined): boolean =>
  isPublishing(publish) && publish?.keys.includes(entry.ticket.key) === true;

/** The outcomes whose pull requests are out of draft: what a machine that publishes before review can publish while they await review. */
const OUT_OF_DRAFT: ReadonlySet<string> = new Set(["reviewed", "ready-pr"]);

/** Whether a run is awaiting review on pull requests out of draft: the runs besides Ready to merge that a machine publishing before review posts, and that {@link shownStatus} shows as Publishing meanwhile. */
const awaitsReviewOutOfDraft = (entry: ViewEntry, status: RunStatus): boolean =>
  (status === "awaiting-review" || status === "not-merging") && OUT_OF_DRAFT.has(entry.outcome?.kind ?? "");

/**
 * Whether a run can be ticked for Publish: its work reaches the point this machine publishes at ({@link reachesPublish}), by default once it is Ready to merge. A published run, a parked one, and one the
 * publish run in progress holds are not. `queuePublish` asks the same, so the board never offers what the server refuses.
 */
export const publishable = (entry: ViewEntry, publish?: ViewPublish, when: PublishWhen = DEFAULT_PUBLISH_WHEN): boolean =>
  reachesPublish(entry, when) && !isParked(entry) && !isBeingPublished(entry, publish);

/**
 * Whether a run's work reaches the point this machine publishes at: Ready to merge under either setting, and, under `awaiting-review`, a run out of draft (`reviewed` or `ready-pr`) whose open pull requests
 * were all read and wait on their review and nothing else ({@link waitsOnlyOnReview}). A draft never does: nothing reaches the channel before a person approved it.
 */
function reachesPublish(entry: ViewEntry, when: PublishWhen): boolean {
  const status = workStatus(entry);
  if (status === "ready-to-merge") return true;
  return when === "awaiting-review" && awaitsReviewOutOfDraft(entry, status) && openPulls(entry).length > 0 && waitsOnlyOnReview(entry);
}

/** The Publish button's words for `count` ticked runs. */
export const publishLabel = (count: number): string => `Publish selected (${count})`;

/** What the Board says about the last publish run: that it is under way, or why it failed. Null once it published, and when there is none. */
export function publishNote(publish: ViewPublish | undefined): string | null {
  if (publish === undefined) return null;
  const runs = `${publish.keys.length} run${publish.keys.length === 1 ? "" : "s"}`;
  if (isPublishing(publish)) return `Publishing ${runs}`;
  return publish.failure === undefined ? null : `Publishing ${runs} failed: ${publish.failure}`;
}

/**
 * The web address of the publish run's terminal, which every run that shows Publishing links on its own row: `terminalLink` with the publish
 * run's workspace and pane in place of the run's own. Null for any other run, and while the publish run has no pane yet.
 */
export const publishTerminalLink = (template: string | null, entry: ViewEntry, publish: ViewPublish | undefined): string | null =>
  shownStatus(entry, publish) === "publishing" ? terminalLink(template, { ...entry, workspace: publish?.workspace, pane: publish?.pane }) : null;

type Choice = Readonly<{ model: string; effort: string }>;

/** The model and effort the tickets queued next run with: the default, with the parts chosen for this batch in its place. */
export const batchChoice = (defaults: Choice, batch: Partial<Choice>): Choice => ({ ...defaults, ...batch });

/**
 * The parts of `chosen` that differ from the default, which is all a batch keeps. A part chosen equal to the default is dropped, so the batch
 * follows the default there when the default changes.
 */
export const batchOverride = (defaults: Choice, chosen: Choice): Partial<Choice> => ({
  ...(chosen.model === defaults.model ? {} : { model: chosen.model }),
  ...(chosen.effort === defaults.effort ? {} : { effort: chosen.effort }),
});

/** Whether a batch runs on the default, having chosen nothing of its own. */
export const isDefaultBatch = (batch: Partial<Choice>): boolean => Object.keys(batch).length === 0;

/** What the Pick footer says beside the batch's model and effort. */
export const batchNote = (defaults: Choice, batch: Partial<Choice>): string =>
  isDefaultBatch(batch) ? "The default" : `These tickets only. The default is ${defaults.model} at ${defaults.effort} effort`;

/** What the Board says about how many workers run at once. */
export const workersLabel = (max: number): string => `Up to ${max} worker${max === 1 ? "" : "s"} at once`;

/** How many of `tickets` have no plan of their own, so would be planned first. */
export const unplannedCount = (tickets: readonly ViewTicket[], plan: RegExp): number => tickets.filter((t) => !hasPlan(t, plan)).length;
