/** The actions a person can take on a run from the board, and the tooltips each action shows. */
import { isCompletedWithPartialOpen } from "../pull-requests/pull-settled.ts";
import { CONCLUDED, openPulls, RESULT_KINDS, type ViewEntry } from "../view-types-and-filters.ts";
import { isParked } from "../waits/crashed-blockers.ts";
import { isBeingPublished } from "./publish-state.ts";
import type { ViewPublish } from "./publish-state.types.ts";
import type { RunAction } from "./run-actions.types.ts";
import { isHeldOnFiles, isTalking, isUnblockedByTicket, workStatus } from "./status-and-holds.ts";


/** Why a person presses Start anyway, shown as its tooltip: the run starts beside the run that holds a path it shares, and the two may conflict on it. */
export const START_ANYWAY_TITLE = "Start this run now, beside the run that holds a path it shares: the two may conflict on that path";

/**
 * Whether a queued run may be started anyway: it is Blocked on an overlap with a run that holds a path it shares, or on the reservation of an older run that touches them, and on no ticket that blocks it, nor
 * on its plan's download (a plan that could not be read). PURE.
 * @param entry the run
 * @param entries the board's runs
 */
const isStartAnywayOffered = (entry: ViewEntry, entries: readonly ViewEntry[]): boolean =>
  entry.phase === "queued" && isUnblockedByTicket(entry, entries) && isHeldOnFiles(entry, entries);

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

/**
 * Whether a finished run holds a worker's proposed edit to its ticket's text, which a person has not applied or discarded.
 * @param entry the run
 */
export const hasEdit = (entry: ViewEntry): boolean => entry.outcome?.edit !== undefined;

/**
 * The actions a run offers. A queued run can be removed, or started anyway when it is Blocked on an overlap ({@link isStartAnywayOffered}), and a live one stopped. A finished run that kept its workspace (parked) can be closed,
 * and only once it is closed can it be retried. Pull requests are results, and are not retried, and nor is a run that concluded with nothing more
 * to do ({@link CONCLUDED}). Drafts awaiting review offer Approve, which marks them ready. Every other finished run with a pull request still open, that
 * its tracker has not completed or canceled and whose pull requests have not all merged or closed, offers Respond to review, which answers their feedback now:
 * whatever its outcome was, and a parked one too, whose workspace Respond closes first. A partial run with a pull request open offers it even when its tracker completed the ticket ({@link isCompletedWithPartialOpen}). EVERY FINISHED RUN OFFERS DISMISS, last, a parked one
 * too, so no run stays on the board for ever: it takes the run off the board and closes its workspace if one is open. A run the publish run under
 * way is posting is the exception: `queue.ts`'s `dismiss` keeps it until it has posted, so it is not offered there either.
 * A talk session offers Talk while it holds its pane: the press finds that pane again rather than opening another.
 * @param entry the run
 * @param publish the board's publish run, when one is posting
 * @param entries the board's runs
 */
export function runActions(entry: ViewEntry, publish?: ViewPublish, entries: readonly ViewEntry[] = []): RunAction[] {
  if (entry.phase === "queued") return isStartAnywayOffered(entry, entries) ? ["start-anyway", "remove"] : ["remove"];
  if (entry.phase !== "finished") return isTalking(entry) ? ["talk", "stop"] : ["stop"];
  return finishedActions(entry, publish);
}

/**
 * The actions a finished run offers: dismiss unless the publish run is posting it, edit when it has one, respond and talk as its status and outcome
 * allow -- a parked run closes first and a draft awaiting review approves first, and retry stays while the run has something to say.
 * A session is worth opening for any run that ended with something to say, and for none that concluded or whose pull requests all merged.
 * @param entry the finished run
 * @param publish the board's publish run, when one is posting
 */
function finishedActions(entry: ViewEntry, publish: ViewPublish | undefined): RunAction[] {
  const dismiss: RunAction[] = isBeingPublished(entry, publish) ? [] : ["dismiss"];
  const edit: RunAction[] = hasEdit(entry) ? ["apply-edit", "discard-edit"] : [];
  const status = workStatus(entry);
  const kind = entry.outcome?.kind;
  const respond: RunAction[] = isRespondOffered(entry, status) ? ["respond"] : [];
  if (isParked(entry)) return [...(isTalking(entry) ? ["talk" as const] : []), "close", ...respond, ...edit, ...dismiss];
  const talk: RunAction[] = hasNothingToSay(kind, status) ? [] : ["talk"];
  if (status === "awaiting-review" && kind === "draft-pr") return ["approve", ...talk, ...edit, ...dismiss];
  const done = kind === undefined || RESULT_KINDS.has(kind) || CONCLUDED.has(kind) || status === "completed";
  return [...respond, ...(done ? [] : ["retry" as const]), ...talk, ...edit, ...dismiss];
}

/**
 * Whether a finished run offers Respond to review: a pull request is open, its tracker and pull requests have not settled it, and it did not conclude or get stopped. PURE.
 * @param entry the finished run
 * @param status the run's status, as {@link workStatus} reads it
 */
function isRespondOffered(entry: ViewEntry, status: string): boolean {
  const kind = entry.outcome?.kind ?? "";
  const isSettled = (status === "completed" || status === "cancelled") && !isCompletedWithPartialOpen(entry);
  return openPulls(entry).length > 0 && !isSettled && !CONCLUDED.has(kind) && kind !== "stopped";
}

/**
 * Whether a finished run left nothing to talk about: it has no outcome, was stopped, concluded, or is completed or canceled. PURE.
 * @param kind the outcome's kind, when it has one
 * @param status the run's status
 */
function hasNothingToSay(kind: string | undefined, status: string): boolean {
  return kind === undefined || kind === "stopped" || CONCLUDED.has(kind) || status === "completed" || status === "cancelled";
}
