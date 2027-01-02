// @ts-check
/** Where a ticket stands: alive, unknown, followed on through its waits, or dead for a reason. */
import type { Blocker, Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { pullAnswer } from "../../board-view/pull-requests/pull-answer.ts";
import { waitsOn } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { isAwaitingNextPass } from "../../board-view/steps/plan-steps/after-merge.ts";
import { CONCLUDED, openPulls, pullsOf,RESULT_KINDS } from "../../board-view/view-types-and-filters.ts";
import { crashedRunOf, isParked } from "../../board-view/waits/crashed-blockers.ts";
import { isAwaitingDeclaration } from "../../board-view/waits/declaration-wait.ts";
import { doesWaitEndIn } from "../../board-view/waits-on.ts";
import { DO_NOT_QUEUE, isOpenBlocker } from "../../idle-fill/detect.ts";
import { isStoppedWithNoWorktree } from "../../plan-stops/stopped-at-plan.ts";
import { retryRefusal } from "../../queue/person-actions/queue-retry-refusal.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { leftToAPersonBy } from "../../queue/run-log.ts";
import { queueToContinue } from "../../queue/steps/queue-next-step.ts";
import { isFollowed } from "../../unblocked/detect.ts";
import type { Board, Edge, Reached, Verdict } from "../detect.types.ts";

/** The most of an outcome's reason a signal repeats. */
const REASON_LIMIT = 160;

const ALIVE: Verdict = { kind: "alive" };
const UNKNOWN: Verdict = { kind: "unknown" };

/**
 * The waits of `entry`, as edges: each ticket `waitsOn` says still holds it.
 * @param entry a queued run
 * @param entries every run on the board
 */
const blockerEdges = (entry: Entry, entries: readonly Entry[]): Edge[] => waitsOn(entry, entries).map(({ key, state, status }) => ({ key, state, status, blocks: true }));

/**
 * Where the run `entry` leaves its ticket. A queued one waits on its blockers or is due to start, one starting or running is at work unless its worker declared a wait on other tickets, and a finished one is judged by what it ended in.
 * @param board what the walk reads
 * @param entry the ticket's run
 * @param reached how the walk came to it
 * @param reached.edge the wait that reached it
 * @param reached.declared the other tickets its worker declared a wait on, if any
 */
export function onBoardVerdict(board: Board, entry: Entry, { edge, declared = [] }: Reached): Verdict {
  if (entry.phase === "finished") return finishedVerdict(board, entry, edge);
  const next = entry.phase === "queued" ? blockerEdges(entry, board.queue.entries) : declared.map((key) => ({ key, blocks: false }));
  return next.length === 0 ? ALIVE : { kind: "follow", next };
}

/**
 * Where the finished run `entry` leaves its ticket: alive when the tracker has settled it, it is in review and not parked on a person, the board is reading what its merged pull requests declared, or it starts its next pass itself; followed when it waits on a ticket; a crash is the `crashed` item's; else dead.
 * @param board what the walk reads
 * @param entry the finished run
 * @param edge the wait that reached it
 */
function finishedVerdict(board: Board, entry: Entry, edge: Edge): Verdict {
  const { key } = entry.ticket;
  if (doesWaitEndIn(entry.trackerState ?? "") || isMovingByItself(entry)) return ALIVE;
  if (entry.waitingOnTicket !== undefined) return { kind: "follow", next: [{ key: entry.waitingOnTicket.key, blocks: false }] };
  if (crashedRunOf(key, board.queue.entries) !== null) return ALIVE;
  return { kind: "dead", why: `${endOf(entry)}, and the tracker says ${edge.status || entry.ticket.status}`, start: startOfFinished(entry) };
}

/** Whether more of the finished run `entry` comes with nobody asked for anything first. PURE. */
const isMovingByItself = (entry: Entry): boolean => !isParkedOnAPerson(entry) && isStillUnderWay(entry);

/** Whether the finished run `entry` asks a person, who has not answered on its pull request ({@link pullAnswer}), and keeps its terminal for the answer: nothing moves it, an open pull request included, until they give it (HEY-666). PURE. */
const isParkedOnAPerson = (entry: Entry): boolean => isParked(entry) && entry.outcome?.kind === "needs-human" && pullAnswer(entry) === null;

/** Whether the finished run `entry` is not over: a pull request is open, the board is reading what its merged ones declared, or its next pass is due. PURE. */
const isStillUnderWay = (entry: Entry): boolean => openPulls(entry).length > 0 || isAwaitingNextPass(entry) || isAwaitingDeclaration(entry);

/**
 * How the finished run `entry` ended, as a signal says it.
 * @param entry the finished run
 */
function endOf(entry: Entry): string {
  const { outcome } = entry;
  const merged = pullsOf(entry).some(({ url }) => entry.pullStates?.[url] === "merged");
  const reason = outcome !== undefined && "reason" in outcome ? outcome.reason.split("\n", 1)[0].slice(0, REASON_LIMIT).trim() : "";
  const ended = outcome === undefined ? "its run finished with no outcome" : `its run finished as ${outcome.kind}`;
  return `${ended} ${merged ? "with only part of it merged" : "without a merge"}${reason === "" ? "" : ` (${reason})`}`;
}

/**
 * The call that starts the ticket of the finished run `entry` again, which depends on what the board would refuse.
 * @param entry the finished run
 */
function startOfFinished(entry: Entry): string {
  const { key } = entry.ticket;
  const kind = entry.outcome?.kind ?? "";
  if (queueToContinue(entry) !== null) return `queue(keys: ["${key}"]) starts what remains`;
  if (CONCLUDED.has(kind) || RESULT_KINDS.has(kind)) return `dismiss(key: "${key}", confirm: true) then queue(keys: ["${key}"]) starts it again`;
  if (isParked(entry) && !isStoppedWithNoWorktree(entry)) return `answer its run (pane(key: "${key}") shows it), or close(key: "${key}", confirm: true) then retry(key: "${key}")`;
  return retryRefusal({ ...entry, workspace: undefined }) === null ? `retry(key: "${key}") starts it again` : `queue(keys: ["${key}"]) starts it`;
}

/**
 * Where a ticket off the board stands, from what the tracker said of it.
 * @param board what the walk reads
 * @param edge the wait that reached it
 */
export function offBoardVerdict(board: Board, edge: Edge): Verdict {
  const facts = board.facts.get(edge.key);
  if (facts === undefined || edge.state === "unknown") return UNKNOWN;
  const { ticket } = facts;
  if (ticket === null) return { kind: "dead", why: "the tracker has no ticket by that key", start: null, missing: true };
  if (doesWaitEndIn(ticket.statusType ?? "") || Object.values(facts.pulls).includes("open") || facts.heldBy !== null) return ALIVE;
  const next = waitsOfOffBoard(board, ticket, facts.blockers);
  if (next.length > 0) return { kind: "follow", next };
  const parked = isParkedByAPerson(board, ticket) ? "; a person parked it" : "";
  return { kind: "dead", why: `it is ${ticket.status} with no run on the board${parked}`, start: `queue(keys: ["${edge.key}"]) starts it` };
}

/**
 * What the off-board `ticket` waits on and starts after by itself: a parent's open sub-issues, or the open blockers of a ticket the `unblocked` pass will queue when they finish.
 * @param board what the walk reads
 * @param ticket as the tracker read it
 * @param blockers the tickets that block it
 */
function waitsOfOffBoard(board: Board, ticket: Ticket, blockers: readonly Blocker[]): Edge[] {
  const children = ticket.children ?? [];
  if (children.length > 0) return children.map((key) => ({ key, blocks: false }));
  if (!willBeQueued(board, ticket)) return [];
  return blockers.filter(isOpenBlocker).map(({ key, state, status }) => ({ key, state, status, blocks: true }));
}

/**
 * Whether the board queues `ticket` once its blockers are done: it follows it ({@link isFollowed}) and no person parked it.
 * @param board what the walk reads
 * @param ticket as the tracker read it
 */
function willBeQueued(board: Board, ticket: Ticket): boolean {
  return board.label !== null && isFollowed(ticket, board.label) && !isParkedByAPerson(board, ticket);
}

/**
 * Whether a person parked `ticket`: the label `do not queue`, or a last run left to a person.
 * @param board what the walk reads
 * @param ticket as the tracker read it
 */
function isParkedByAPerson(board: Board, ticket: Ticket): boolean {
  const labelled = (ticket.labels ?? []).some(({ name }) => name.trim().toLowerCase() === DO_NOT_QUEUE);
  return labelled || leftToAPersonBy(board.queue, ticket.key) !== null;
}
