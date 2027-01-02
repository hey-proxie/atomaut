// @ts-check
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { afterMergeQueueView, afterMergeTicketView } from "../after-merge/route.ts";
import { ENDED_TICKETS } from "../board-view/file-holds/overlap-hold/holding-runs.ts";
import { isNoReviewerLine } from "../board-view/pull-reviews/pull-review-state.ts";
import { rereviewedBlocks } from "../board-view/pull-reviews/rereviewing.ts";
import type { CiView } from "../board-view/run-view/ci-note.types.ts";
import { openPulls, type StartPlace } from "../board-view/view-types-and-filters.ts";
import { doesWaitEndIn } from "../board-view/waits-on.ts";
import { ciViewOf } from "../ci-spend/view.ts";
import { idleFillQueueView } from "../idle-fill/figures.ts";
import { liveRunsOf } from "../queue/live-runs.ts";
import { mendedResult } from "../queue/mended-request.ts";
import type { MendableRun, ShownRun } from "../queue/mended-request.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import { isTicketWriter } from "../queue/writer-modes.ts";
import { repositoryHoldOf } from "../repo-holds/holds.ts";
import { shortRunTurns } from "../short-run-turn/turn.ts";
import { startPlaces } from "../start-order/start-place.ts";
import type { ListTicket, NoReviewerField, QueueEntryView, RepositoryHoldField, RereviewingField, StartPlaceField, ViewBoard } from "./queue-view.types.ts";

/**
 * The fields of a run the list pages read. It is the fields of `ViewEntry` (`board-view/view-types-and-filters.ts`), which every function the pages run on a run is typed by, and `tokens`, which a row draws. The UI's types
 * name a run by this list, so a page that reads a field left out fails its `tsc`.
 * The pages poll the list every 5 s, so it keeps only the fields the list pages read, to stay small over a slow link.
 */
export const LIST_FIELDS = [
  "ticket", "phase", "outcome", "waiting", "prompt", "allowance", "loginHeld", "providerWait", "declined", "trackerState", "pullStates", "queuedAt", "startedAt", "finishedAt", "workspace", "pane", "blockers", "model", "effort", "pathsFailure", "pathsRetryAt", "blockersReadAt", "blockersFailure", "toolVersion",
  "stoppedForUpdate", "stoppedForBlocker", "ciHold", "resume", "idleSince", "idleBackground", "sessionWait", "fitWait", "sessionNote", "overlapOverride", "waitSince", "overlapSince", "reservedSince", "waitedPaths", "waitedUnnamed", "repos", "plan", "planned", "ticketChange", "ticketChanges", "learned", "review", "batch", "talkFrom",
  "blockersDeclared", "findingsUnread", "talk", "partial", "declared", "declarationUnread", "partialOverruled", "steps", "continues", "stepBase", "completedBy", "reopenFailure", "afterMerge", "planSteps", "plannedRepo", "projectRepo", "hasNoProjectRepo", "paths", "regionPaths", "generated", "neverHold", "movedPaths", "movedFor", "overlapStack", "pushed", "committedFiles", "stepPaths", "pullFiles", "fileRelease", "waitMerged",
  "published", "worker", "handedBack", "readopted", "lostInRestart", "working", "verdictNotPosted", "reviewerRefused", "mergeNote", "retargets", "stackBase", "checkHeads", "queueHeads", "cancelledRerunStopped", "outcomeHeads", "outcomeBlocks", "pullHeads", "decisionsSettled", "tokens", "waitingOnTicket", "opened", "crashRetry", "autoAnswer", "brokenBlockers", "cycleRound",
] as const satisfies readonly (keyof Entry)[];


/** A run as the list is sent it. */
export type QueueListEntry = Readonly<Omit<Pick<Entry, (typeof LIST_FIELDS)[number]>, "ticket" | "talkFrom" | "cycleRound"> & {
  ticket: ListTicket;
  talkFrom?: QueueListEntry;
  /** The planner's round for a wait cycle (A11-497), as the list reads it: the cycle's id alone, not the run it replaced. */
  cycleRound?: Readonly<{ id: string }>;
  ci?: CiView;
  /** Set on a queued run whose repository the board holds (HEY-109): see `ViewEntry.repoHold`. */
  repoHold?: Readonly<{ repo: string; reason: string }>;
  /** Set on a run with a pull request the reviewer is looking at again (HEY-277, HEY-325): see `ViewEntry.rereviewing`. */
  rereviewing?: readonly string[];
  /** Set on a run with a pull request whose reviewer has long been refused (HEY-706): see `ViewEntry.noReviewer`. */
  noReviewer?: Readonly<Record<string, string>>;
  /** Set on a queued run that can start or keeps its planner's slot (HEY-276): see `ViewEntry.startPlace`. */
  startPlace?: StartPlace;
}>;



/** The phases in which a run holds or contests paths. */
const PATH_PHASES: ReadonlySet<string> = new Set(["queued", "starting", "running"]);

/**
 * Whether nothing reads the files a run claimed (`paths`, `stepPaths`, `pullFiles`): it is neither queued nor live, and its ticket has ended, so it holds no path (`holds` and `contested` in `board-view/file-holds/overlap-hold.ts`) and
 * is no wait. PURE.
 * @param entry the run
 */
const isClaimingNothing = (entry: Entry): boolean => !PATH_PHASES.has(entry.phase) && ENDED_TICKETS.has(entry.trackerState ?? "");

/**
 * A step-by-step plan's `stepPaths` keeps its keys, since which step a run is on is told by them (`currentStepOf`), and loses the files.
 * @param stepPaths the files each step claims, by step
 */
const withoutFiles = (stepPaths: NonNullable<Entry["stepPaths"]>): NonNullable<Entry["stepPaths"]> => Object.fromEntries(Object.keys(stepPaths).map((step) => [step, []]));


/**
 * The CI of a run for the page, from the runs the board holds (A11-261).
 * @param board the board the CI budget is read from
 * @param queue the queue the run is in
 * @param entry the run
 */
const ciOf = (board: ViewBoard, queue: Queue, entry: Entry): CiView | undefined => ciViewOf(queue, entry, queue.ciBudget ?? board.settings.ciBudgetMinutes);

/** What `/api/queue` answers, and every route that changes the queue. The UI's client names this type, so a field renamed here fails its `tsc`. */
export type QueueView = ReturnType<typeof queueView>;

/**
 * The queue as the pages read it: the stored queue with each run as the list sends it, and why runs are held (`tickets.preflight`), or null while none is. The page's one picture of what the board is doing. `shortRuns` are the queued
 * short runs in the order they are offered a slot (HEY-284), worked out here and never stored.
 * The tally of interventions, the record of removals and the runs' logs are not sent, except the events that opened a pull request: `/api/interventions` answers the tally, and a run's page reads its own log.
 * `live` holds every live run, counted by the rule `update` uses, writer runs of every mode and the publish run among them, because `atomaut mcp`'s `restart_board` refuses to restart under any of them.
 * `update` is read once, so the banner and each run's line agree.
 * @param board the board the queue is read from
 */
export function queueView(board: ViewBoard) {
  const stored = board.store.get();
  const queue = withoutKeys(stored, "ciSpend", "ciBudget", "interventions", "runLog", "removals");
  const pulls = board.pool.pullReviews?.() ?? {};
  const now = (board.now ?? Date.now)();
  const places = startPlaces(stored, now);
  const shortRuns = shortRunTurns(stored, now);
  const entries = queue.entries.map((entry) => ({ ...listEntry(entry, ciOf(board, board.store.get(), entry)), ...repositoryHoldField(entry, stored), ...rereviewingField(entry, pulls), ...noReviewerField(entry, pulls), ...startPlaceField(places.get(entry.ticket.key)) }));
  return { ...queue, entries, shortRuns, live: liveRunsOf(board.store.get()), publishWhen: board.settings.publishWhen, openedPullLog: openedPullLog(stored.runLog), writers: (queue.writers ?? []).filter(isTicketWriter).map((run, _, runs) => shownWriter(run, runs)), held: board.pool.held?.() ?? null, pulls, claimWarning: board.pool.claimWarning?.() ?? null, hostAlerts: board.pool.hostAlerts?.() ?? [], update: board.update(),
    ...afterMergeQueueView(board.settings.stateDir, (board.now ?? Date.now)()), ...idleFillQueueView(board.settings, (board.now ?? Date.now)()) };
}

/**
 * The hold a queued run's repository is under, as its card is sent it (HEY-109): `{ repoHold: { repo, reason } }`, or nothing for a run whose repository is not held. PURE.
 *
 * @param entry the run
 * @param queue the queue holding the repositories
 */
function repositoryHoldField(entry: Entry, queue: Queue): RepositoryHoldField {
  const repositoryHold = repositoryHoldOf(entry, queue);
  return repositoryHold === undefined ? {} : { repoHold: repositoryHold };
}

/**
 * The pull requests of a run that the reviewer is looking at again, as the run is sent them (HEY-277, HEY-325): `{ rereviewing }`, or nothing for any other run. PURE.
 *
 * @param entry the run
 * @param pulls the review line of each open pull request, by its address
 */
function rereviewingField(entry: Entry, pulls: Readonly<Record<string, string>>): RereviewingField {
  const rereviewing = rereviewedBlocks(entry, pulls);
  return rereviewing.length === 0 ? {} : { rereviewing };
}

/** The lines, of all the lines `pulls`, of the open pull requests of `entry` whose reviewer has long been refused, as the run is sent them (HEY-706): `{ noReviewer }`, or nothing. PURE. */
function noReviewerField(entry: Entry, pulls: Readonly<Record<string, string>>): NoReviewerField {
  const refused = openPulls(entry).flatMap(({ url }): [string, string][] => (isNoReviewerLine(pulls[url]) ? [[url, pulls[url]]] : []));
  return refused.length === 0 ? {} : { noReviewer: Object.fromEntries(refused) };
}

/**
 * A run's place in the start order as the list is sent it (HEY-276): `{ startPlace }`, or nothing for a run that has none. PURE.
 *
 * @param startPlace the run's place, when it can start or keeps its planner's slot
 */
const startPlaceField = (startPlace: StartPlace | undefined): StartPlaceField => (startPlace === undefined ? {} : { startPlace });

/**
 * The events of each run's log that say the board opened a pull request for it, by ticket key: the whole of the log the Runs page reads (`unlistedPulls`, A11-286), which is the run's own page's to read in full.
 * @param runLog the log of each run, by ticket key
 */
function openedPullLog(runLog: Queue["runLog"] = {}): Readonly<Record<string, readonly RunEvent[]>> {
  return Object.fromEntries(Object.entries(runLog).flatMap(([key, events]) => {
    const opened = events.filter(({ kind }) => kind === "pr-opened");
    return opened.length === 0 ? [] : [[key, opened]];
  }));
}

/**
 * A new-ticket run as the board sends it: without its Grill's ticket text and the entries the board wrote into it, which the board keeps to compare (A11-134, HEY-406), and without what it keeps to read a mended request.
 * One a retry mended carries the retry's result and names the retry as `mendedBy` (HEY-691).
 * @param run the writer run as the board holds it
 * @param runs every new-ticket request of the board, `run` among them
 */
export function shownWriter<Run extends MendableRun>(run: Run, runs: readonly MendableRun[]): ShownRun<Run> {
  const shown = withoutKeys(run, "startedFrom", "boardRecords", "mended", "retriedBefore");
  const mended = mendedResult(run, runs);
  if (mended === undefined) return shown;
  const { by, ...result } = mended;
  return { ...shown, ...result, mendedBy: by };
}

/** A run as the list is sent it: its list fields without those it is not read for (see {@link unreadFields}), its ticket's key, title and address, its last ticket change, and its CI. PURE.
 * @param entry the run as the board holds it
 * @param ci the run's CI, when the board has it
 */
export function listEntry(entry: Entry, ci?: CiView): QueueListEntry {
  const { ticket: { key, title, url, branch }, ticketChanges, talkFrom, stepPaths, cycleRound, ...kept } = listedFieldsOf(entry);
  return {
    ...kept, ticket: { key, title, url, branch },
    ...(cycleRound && { cycleRound: { id: cycleRound.id } }),
    ...(ticketChanges && { ticketChanges: ticketChanges.slice(-1) }),
    ...(stepPaths && { stepPaths: isClaimingNothing(entry) ? withoutFiles(stepPaths) : stepPaths }),
    ...(talkFrom && { talkFrom: listEntry(talkFrom as Entry) }),
    ...(ci !== undefined && { ci }),
  };
}

function listedFieldsOf(entry: Entry): Entry {
  const unread = unreadFields(entry);
  const fields = LIST_FIELDS.filter((field) => entry[field] !== undefined && !unread.includes(field));
  return Object.fromEntries(fields.map((field) => [field, entry[field]])) as unknown as Entry;
}

/**
 * The fields the page's code reads of a run only in a case this run is not in, so the list leaves them out: the pull requests a queued run's planner learns from are shown for a queued run alone (`learnsFrom`), and
 * what a blocker's merged pull requests declared is looked at only for a blocker the tracker has not completed, canceled or marked a duplicate (`isDoneFor`, `doesWaitEndIn`). PURE.
 * @param entry the run
 */
function unreadFields(entry: Entry): readonly (keyof Entry)[] {
  const filesUnread: readonly (keyof Entry)[] = isClaimingNothing(entry) ? ["paths", "pullFiles"] : [];
  const learnedUnread: readonly (keyof Entry)[] = entry.phase === "queued" ? [] : ["learned"];
  const declaredUnread: readonly (keyof Entry)[] = (entry.blockers ?? []).every(({ state }) => doesWaitEndIn(state)) ? ["blockersDeclared", "findingsUnread"] : [];
  return [...filesUnread, ...learnedUnread, ...declaredUnread];
}

/**
 * One run in full, with its log, as `GET /api/queue/<key>` answers it; null for a ticket the queue holds no run of.
 * @param board the board the queue is read from
 * @param key the ticket key of the run
 */
export function queueEntryView(board: ViewBoard, key: string): QueueEntryView | null {
  const queue = board.store.get();
  const entry = queue.entries.find((candidate) => candidate.ticket.key === key);
  if (entry === undefined) return null;
  const ci = ciOf(board, queue, entry);
  return { entry: { ...shownEntry(entry), ...(ci !== undefined && { ci }), ...rereviewingField(entry, board.pool.pullReviews?.() ?? {}), ...noReviewerField(entry, board.pool.pullReviews?.() ?? {}) }, runLog: queue.runLog?.[key] ?? [], ...afterMergeTicketView(board.settings.stateDir, key) };
}

/**
 * A run as its own page is sent it, without the copies of its ticket's text the board keeps to tell a change by (`briefedAgainst`, `plannerRead`, `plannedAgainst`; A11-167, HEY-253) or the entries it wrote into it (`boardRecords`): the page draws a change from `ticketChange` and
 * `ticketChanges`, which hold the two texts of a change, and each run already carries its ticket. The step a conflict round holds back (`afterRound`, A11-286) is a whole entry of its own, and is not sent.
 * @param entry the run as the queue holds it
 */
export function shownEntry(entry: Entry): Entry {
  const { ticketChanges, talkFrom } = entry;
  const shown = withoutKeys(entry, "briefedAgainst", "boardRecords", "plannerRead", "plannedAgainst", "afterRound", "ticketChanges", "talkFrom");
  return { ...shown, ...(ticketChanges && { ticketChanges: ticketChanges.slice(-1) }), ...(talkFrom && { talkFrom: shownEntry(talkFrom as Entry) }) };
}
