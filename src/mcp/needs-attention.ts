// @ts-check
import { IDLE_RESUME_MS } from "../ticket-mode/background-work/idle-limit.ts";
import { crashedHoldsNote, crashedRunOf, isParked } from "../ticket-mode/board-view/crashed-blockers.ts";
import { hasOwnReason, isDeclarationUnread } from "../ticket-mode/board-view/declaration-wait.ts";
import { mergeNote, notMergingLine } from "../ticket-mode/board-view/not-merging.ts";
import { outOfQueuePulls, outOfQueueWords } from "../ticket-mode/board-view/out-of-queue.ts";
import type { OutOfQueuePull } from "../ticket-mode/board-view/out-of-queue.types.ts";
import type { PlanStep } from "../ticket-mode/board-view/plan-steps.types.ts";
import { remainingStepOf, stalledAfterMerge } from "../ticket-mode/board-view/plan-steps/after-merge.ts";
import { conflictingPulls, conflictNote } from "../ticket-mode/board-view/pull-conflict.ts";
import { pullLabel } from "../ticket-mode/board-view/pull-label.ts";
import { runStatus, waitsOn } from "../ticket-mode/board-view/pull-status-and-notes/status-and-holds.ts";
import { cancelledStopNote, reasonOf } from "../ticket-mode/board-view/run-reason.ts";
import { namingItsStop } from "../ticket-mode/board-view/run-reason/stop-naming.ts";
import type { ViewEntry } from "../ticket-mode/board-view/view-types-and-filters.ts";
import { openPulls } from "../ticket-mode/board-view/view-types-and-filters.ts";
import { NO_START_MS, noStartForMs } from "../ticket-mode/instance-health/no-start.ts";
import { respondRefusalFor, startCallsOf } from "../ticket-mode/plan-stops/start-calls.ts";
import { idlePassOf } from "../ticket-mode/queue/queue-pass-ending.ts";
import { isDefectSentence } from "../ticket-mode/run-environment/trust-defect.ts";
import { SESSION_ASK_PREFIX } from "../ticket-mode/session-asks/session-ask-words.ts";
import type { SessionAsk } from "../ticket-mode/session-asks/session-asks.types.ts";
import { isExplainedBy as explainedBy } from "../ticket-mode/stalls/detect.ts";
import { boardSignalItems, withoutSignalledHold } from "./attention/board-signal-items.ts";
import { failedRequestItems } from "./attention/failed-requests.ts";
import { withGroupedFilings } from "./attention/filing-items.ts";
import { findingsBacklogItems } from "./attention/findings-backlog.ts";
import { ATTENTION_LANES, laneOf } from "./attention/lanes.ts";
import { longWaitItems } from "./attention/long-wait.ts";
import { personCheckItems } from "./attention/person-checks.ts";
import { queueHeldItems } from "./attention/queue/queue-held.ts";
import { queueStalledItems } from "./attention/queue/queue-stalled.ts";
import { repositoryHeldItems } from "./attention/repository-held.ts";
import { shortRunWaitingItems } from "./attention/short-run-waiting.ts";
import type { HealthRead, QueueRead } from "./board/board-reads.types.ts";
import type { AttentionItem, AttentionReads, LanedItem, RunFigures, StartingStall } from "./needs-attention.types.ts";

/** How long a pull request may be approved and out of the merge queue, or the board may start nothing it could, before it is listed: the ticket's 20 minutes (A11-467, and `stuck.sh`'s, A11-481). */
export const STUCK_MINUTES = 20;
const MINUTE_MS = 60_000;

/** The kinds of item, most urgent first: the order the list is in. */
export const ATTENTION_KINDS = [
  "session-ask", "trust-defect", "needs-you", "person-check", "claude-login", "repo-held", "request-failed", "followed-pull", "review-hold-failed", "run-frozen", "reviewer-missing", "store-restarted", "dashboard-not-installed", "pressure-cause", "idle-at-prompt", "tracker-full", "findings-backlog", "crashed", "reviewer-stalled", "not-merging", "round-not-done", "approval-not-covering-head", "unread-pull", "workflow-not-starting", "not-starting", "short-run-waiting", "release-failed", "scheduled-run-failed", "scheduled-run-no-machine", "auto-update-stopped", "failure-repeats", "queue-held", "queue-stalled", "unblocked-idle", "target-missed", "ticketless-pull", "followed-pull-waiting", "stalled", "long-wait", "person-check-parked", "board-load", "idle-fill-cap", "filing-held", "pull-conflict", "pull-red",
] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];


/** The kinds of item worked out here that never explain a stall. */
const EXPLAINS_NO_STALL: ReadonlySet<string> = new Set(["idle-at-prompt", "person-check", "person-check-parked"]);

const ENDED_TICKET: ReadonlySet<string> = new Set(["completed", "canceled", "duplicate"]);

/**
 * Each session ask the board lists: a run waits on something only the person's session can do. PURE.
 * @param asks the session asks to list, each with its run's key
 */
const askItems = (asks: readonly SessionAsk[]): AttentionItem[] =>
  asks.map(({ key, ask, sentAt }) => ({ kind: "session-ask", key, ask, reason: `${SESSION_ASK_PREFIX}${ask}`, since: sentAt, act: answerAct(key, asks.filter((other) => other.key === key).length) }));

/** The call that answers an ask of the run `key`, which has `open` asks listed: with more than one, the tool needs to be told which. PURE. */
const answerAct = (key: string, open: number): string => {
  const which = open > 1 ? `ask: "<this item's ask field, from detail: true>", ` : "";
  return `answer_session_ask(key: "${key}", ${which}result: "<what you saw>") once you have run it`;
};

/**
 * Where a run that is not finished shows its dialog: `; pane <pane> in workspace <workspace>` when the board names both (A11-479), else nothing. PURE.
 * @param entry the card of the run, from the board's queue
 */
const paneWords = (entry: ViewEntry): string =>
  (entry.phase === "finished" || entry.pane === undefined || entry.workspace === undefined ? "" : `; pane ${entry.pane} in workspace ${entry.workspace}`);


/**
 * Whether no run has started for {@link STUCK_MINUTES}, or none ever has. PURE.
 * @param runs the run figures from the board's health read
 */
const hasStartedNothingLately = (runs: RunFigures): boolean => runs.sinceLastStartMs === null || runs.sinceLastStartMs > STUCK_MINUTES * MINUTE_MS;

/**
 * How long the board's hold has stood, in ms: the figure the board serves, or, from an instance older than A11-473 that does not serve it, the time since the last start, which a hold cannot outlast (null: no run
 * has started since the board began). PURE.
 * @param runs the run figures from the board's health read
 */
const holdAgeMs = (runs: RunFigures): number | null => (typeof runs.holdingForMs === "number" ? runs.holdingForMs : runs.sinceLastStartMs);

/**
 * Whether the board holds every queued run on purpose, and has for longer than the watchdog's no-start window. PURE.
 * @param runs the run figures from the board's health read
 */
const isHeldPastWindow = (runs: RunFigures): boolean => {
  if (!runs.holding) return false;
  const held = holdAgeMs(runs);
  return held === null || held > NO_START_MS;
};

/**
 * Whether a paused board holds queued runs and has started nothing lately (or its figures are unread). PURE.
 * @param queue the board's queue read
 * @param queued how many queued runs there are
 * @param runs the run figures, or undefined when the health read has none
 */
const isPausedWithWork = (queue: QueueRead, queued: number, runs: RunFigures | undefined): boolean =>
  queue.paused === true && queued > 0 && (runs === undefined || hasStartedNothingLately(runs));

/** The call that starts a round on `entry`'s pull requests, followed by `purpose`, or, when the board would refuse it, why. PURE. */
const respondAct = (entry: ViewEntry, purpose = ""): string => {
  const refusal = respondRefusalFor(entry);
  return refusal === null ? `respond(key: "${entry.ticket.key}")${purpose}` : `no board action: ${refusal}`;
};

/**
 * Each finished run with an open pull request that conflicts with its base, in the card's words. PURE.
 * @param entries the view entries of the board's queue
 */
const conflictItems = (entries: readonly ViewEntry[]): AttentionItem[] =>
  entries.filter((entry) => conflictingPulls(entry).length > 0).map((entry) => ({ kind: "pull-conflict", key: entry.ticket.key,
    reason: conflictNote(entry) ?? conflictingPulls(entry).map(({ url }) => `${pullLabel(url)} conflicts`).join("; "), since: entry.finishedAt ?? null, act: respondAct(entry) }));

/**
 * Everything to act on in the board's reads (`asks`, `queue`, `health`, `signals`, `filings`) at `now`, the reads given as `reads`, in lane order (needs you first, a kind this version does not know last of all), within a lane the most urgent kind first, and within a kind the oldest first. PURE.
 * It runs the same pure functions over the same list view as the page, so its words match the page's, and a change to a card changes this list too.
 */
export function attentionItems(reads: AttentionReads, now: number): LanedItem[] {
  const { asks, queue, health } = reads;
  const [{ entries }, signals, filings] = [queue, reads.signals ?? null, reads.filings ?? null];
  const items = [...askItems(asks), ...trustDefectItems(entries, now), ...needsYouItems(entries, now), ...personCheckItems(queue), ...repositoryHeldItems(queue), ...failedRequestItems(queue), ...idleItems(entries, now), ...boardSignalItems(signals), ...crashedItems(entries, now), ...notMergingItems(entries, now), ...notStartingItems(queue, health), ...shortRunWaitingItems(queue, health, now), ...queueHeldItems(queue, health),
    ...(queue.paused === true ? [] : queueStalledItems(entries, now, STUCK_MINUTES * MINUTE_MS)), ...longWaitItems(entries, now), ...conflictItems(entries), ...redItems(entries), ...findingsBacklogItems(filings, now)];
  const laned = withGroupedFilings(withoutSignalledHold(withoutExplainedStalls(items), signals), filings).map((item): LanedItem => ({ ...item, lane: laneOf(item) }));
  return laned.toSorted((a, b) => unknown(a) - unknown(b) || ATTENTION_LANES.indexOf(a.lane) - ATTENTION_LANES.indexOf(b.lane) || rank(a) - rank(b) || (a.since ?? now) - (b.since ?? now));
}

/**
 * Whether `entry`'s agent has sat idle at its prompt, at `now`, past the pool's own limit while its run counts as working (HEY-5): not on a dialog, which is `needs-you`, not out of allowance or held at the host's Claude login, and with no background work it
 * waits on. PURE.
 */
const isIdleAtPrompt = (entry: ViewEntry, now: number): boolean => entry.phase === "running" && entry.idleSince !== undefined && now - entry.idleSince > IDLE_RESUME_MS
  && entry.waiting !== true && entry.allowance === undefined && entry.loginHeld === undefined && entry.idleBackground !== true;

/** Each run of `entries` whose agent sits idle at its prompt at `now`, with how to read its terminal and type into it. PURE. */
function idleItems(entries: readonly ViewEntry[], now: number): AttentionItem[] {
  return entries.filter((entry) => isIdleAtPrompt(entry, now)).map((entry) => {
    const key = entry.ticket.key;
    const since = entry.idleSince as number;
    return { kind: "idle-at-prompt", key, since, reason: `${key} has sat idle at its prompt since ${new Date(since).toISOString().slice(11, 16)}Z${paneWords(entry)}`,
      act: `pane(key: "${key}") shows it; pane_input(key: "${key}", text: "continue", confirm: true) sends it on` };
  });
}

/** `items` less each `stalled` item that another item already explains (A11-552): the specific detectors keep priority, and one stall is listed once. This catches what the board's own sweep cannot see, the items worked out here. An `idle-at-prompt` item explains none (HEY-5): the operator run may answer a stalled run, and not an idle one. A `person-check` or `person-check-parked` item explains none either (HEY-491): a check left to run says nothing of why its ticket's run went quiet. PURE. */
const withoutExplainedStalls = (items: readonly AttentionItem[]): AttentionItem[] => {
  const explaining = items.filter((item) => !EXPLAINS_NO_STALL.has(item.kind));
  return items.filter((item) => item.kind !== "stalled" || item.target === undefined || !explainedBy(item.target, explaining));
};

/**
 * Where an item stands in the list: the place of its kind, as {@link rankOf} says it. PURE.
 * @param item the item to place
 */
const rank = (item: AttentionItem): number => rankOf(item.kind);

/**
 * Whether an item is of a kind this version does not know, so that it is listed last of all: 1 for such an item, else 0. PURE.
 * @param item the item to test
 */
const unknown = (item: AttentionItem): number => (rank(item) === ATTENTION_KINDS.length ? 1 : 0);

/** Where items of `kind` stand in the list: its place in {@link ATTENTION_KINDS}, or last for a kind a newer board serves that this version does not know (A11-542), never first. PURE. */
function rankOf(kind: string): number {
  const place = ATTENTION_KINDS.indexOf(kind as AttentionKind);
  return place === -1 ? ATTENTION_KINDS.length : place;
}

/**
 * Each finished run with an open pull request whose required checks failed at its head. PURE.
 * @param entries the view entries of the board's queue
 */
function redItems(entries: readonly ViewEntry[]): AttentionItem[] {
  return entries.filter((entry) => entry.phase === "finished").flatMap((entry) => {
    const red = openPulls(entry).flatMap(({ url }) => {
      const checks = entry.pullHeads?.[url]?.red ?? [];
      return checks.length === 0 ? [] : `${pullLabel(url)} is red: ${checks.join(", ")}`;
    });
    return red.length === 0 ? [] : { kind: "pull-red", key: entry.ticket.key, reason: red.join("; "), since: entry.finishedAt ?? null, act: respondAct(entry) } as const;
  });
}

/**
 * The board itself when it starts nothing: a paused board with queued runs, since it starts nothing until it is unpaused; a board that holds every queued run on purpose for longer than the watchdog's no-start window
 * ({@link holdItems}, A11-473); or one that could start a run and has started none for long enough ({@link stallOf}). PURE.
 * A paused queue is listed only by the paused item, so it is never listed twice; a hold with nothing queued, such as an update draining an idle board, holds back no run.
 * @param queue the board's queue read
 * @param health the health read, or null when it could not be read
 */
function notStartingItems(queue: QueueRead, health: HealthRead | null): AttentionItem[] {
  const runs = health?.figures?.runs;
  const queued = queue.entries.filter(({ phase }) => phase === "queued").length;
  if (isPausedWithWork(queue, queued, runs)) {
    return [{ kind: "not-starting", key: null, reason: `the board is paused with ${queued} queued run${queued === 1 ? "" : "s"}`, since: holdBegan(health), act: "unpause()" }];
  }
  if (runs === undefined) return [];
  if (queue.paused !== true && queued > 0 && isHeldPastWindow(runs)) return holdItems(runs, health);
  const stall = stallOf(runs, health);
  return stall === null ? [] : stuckStartItem(runs, stall, health);
}


const RESTARTS_A_STALL = "the watchdog restarts a board that starts nothing";
const RESTARTS_ONLY_AN_UNBROKEN_STALL = `the watchdog restarts a board only for a run that stays startable for ${NO_START_MS / MINUTE_MS} min; board_status says what holds each queued run`;

/**
 * The stall in starting to be listed from `runs`, else null: the stall as the watchdog counts it ({@link noStartForMs}, with the uptime in `health`) once it passes {@link STUCK_MINUTES}, or
 * the time since the last start when {@link isRestartUnhelpful}, or else the startable time in all when it is a {@link stallThatComesAndGoes}. PURE.
 */
function stallOf(runs: RunFigures, health: HealthRead | null): StartingStall | null {
  const counted = noStartForMs(runs, health?.figures?.uptimeMs);
  if (counted !== null && counted > STUCK_MINUTES * MINUTE_MS) return { words: startlessFor(counted), action: RESTARTS_A_STALL };
  return isRestartUnhelpful(runs, health) ? { words: startlessSinceRestart(runs), action: RESTARTS_A_STALL } : stallThatComesAndGoes(runs);
}

/** `ms` as the item says how long nothing has started. PURE. */
const startlessFor = (ms: number): string => `no run has started for ${Math.round(ms / MINUTE_MS)} min`;

/** How long nothing has started by `runs`, on a board the watchdog restarted, as the item says it. PURE. */
const startlessSinceRestart = (runs: RunFigures): string => (runs.sinceLastStartMs === null ? "no run has started, although the watchdog restarted the board" : startlessFor(runs.sinceLastStartMs));

/** Whether a run of `runs` could start now and none has for more than {@link STUCK_MINUTES}. PURE. */
const isStartingStalled = (runs: RunFigures): boolean => runs.startable > 0 && runs.freeSlots > 0 && hasStartedNothingLately(runs);

/**
 * The stall of a board whose queued runs, by `runs`, are startable only now and then: {@link isStartingStalled}, and they could start for more than {@link STUCK_MINUTES} in all since the last start. Each gap
 * resets what {@link noStartForMs} counts from, so neither it nor the watchdog ever gets there (HEY-271). Null otherwise, and from an instance that serves no total. PURE.
 */
function stallThatComesAndGoes(runs: RunFigures): StartingStall | null {
  const inAllMs = runs.startableInAllMs ?? 0;
  if (!isStartingStalled(runs) || inAllMs <= STUCK_MINUTES * MINUTE_MS) return null;
  return { words: `no run has started, although runs could for ${Math.round(inAllMs / MINUTE_MS)} min in all`, action: RESTARTS_ONLY_AN_UNBROKEN_STALL };
}

/**
 * Whether {@link isStartingStalled} of `runs`, and `health` says the watchdog restarted the board for `no-start` lately ({@link hasRestartedForNoStartLately}). Each restart resets what
 * {@link noStartForMs} counts from, and the watchdog restarts again before that count reaches the item's limit, so restarts that do not help would otherwise never be listed (HEY-251). PURE.
 */
const isRestartUnhelpful = (runs: RunFigures, health: HealthRead | null): boolean => isStartingStalled(runs) && hasRestartedForNoStartLately(health);

/**
 * Whether the last restart `health` records was for `no-start`, less than {@link STUCK_MINUTES} ago, so that an old one does not list a run queued just now (HEY-259). Where nothing has started for longer than that, such a
 * restart is also later than the last start. PURE.
 */
function hasRestartedForNoStartLately(health: HealthRead | null): boolean {
  const last = health?.watchdog?.last;
  const at = health?.figures?.at;
  if (at === undefined || last?.reason !== "no-start") return false;
  return at - last.at < STUCK_MINUTES * MINUTE_MS;
}

/**
 * The board's one item for a stall in starting: the queued runs it would start, the slots free, and how long nothing has started, with why the board has no action and the hold's reason where the board says it holds. PURE.
 * @param runs the run figures
 * @param stall the stall, from {@link stallOf}
 * @param health the health read
 * @returns the one item
 */
function stuckStartItem(runs: RunFigures, stall: StartingStall, health: HealthRead | null): AttentionItem[] {
  const why = runs.holding ?? health?.figures?.fill.lastEarlyReturn?.reason ?? null;
  return [{ kind: "not-starting", key: null, reason: `${runs.startable} queued run${runs.startable === 1 ? "" : "s"} could start and ${runs.freeSlots} slot${runs.freeSlots === 1 ? " is" : "s are"} free, but ${stall.words}`,
    since: null, act: `no board action: ${stall.action}${why === null ? "" : `; it holds because ${why}`}` }];
}

/**
 * When the board's hold began, in ms, when the board says how long it has stood; else null. PURE.
 * @param health the health read, or null when it could not be read
 */
function holdBegan(health: HealthRead | null): number | null {
  const figures = health?.figures;
  const held = figures?.runs.holdingForMs;
  return figures === undefined || figures === null || typeof held !== "number" ? null : figures.at - held;
}

/**
 * The board's one item for a hold of every queued run that has lasted past the watchdog's window, with the hold's reason and how long. PURE.
 * @param runs the run figures from the board's health read
 * @param health the health read, or null when it could not be read
 */
function holdItems(runs: RunFigures, health: HealthRead | null): AttentionItem[] {
  const held = holdAgeMs(runs);
  const minutes = held === null ? "since the board began" : `for ${Math.round(held / MINUTE_MS)} min`;
  return [{ kind: "not-starting", key: null, reason: `the board holds every queued run on purpose: ${runs.holding}, ${minutes}`, since: holdBegan(health),
    act: "no board action: the board starts them once this hold ends" }];
}

/**
 * Each finished run with an approved pull request out of the merge queue for more than {@link STUCK_MINUTES}: green and unqueued, held behind a cancelled run, armed and BLOCKED with checks that have not passed, or not armed (A11-481); in the
 * card's words where it has them. PURE.
 * The card does not count an approved pull request armed and BLOCKED on a check that never finished, so `outOfQueuePulls` lists it.
 * @param entries the view entries of the board's queue
 * @param now the current time in ms
 */
function notMergingItems(entries: readonly ViewEntry[], now: number): AttentionItem[] {
  return entries.filter((entry) => entry.phase === "finished").flatMap((entry) => {
    const stuck = openPulls(entry).filter(({ url }) => isStuckPull(entry, url, now));
    const outOfQueue = outOfQueuePulls(entry, now, STUCK_MINUTES).filter(({ url }) => stuck.every((pull) => pull.url !== url));
    if (stuck.length === 0 && outOfQueue.length === 0) return [];
    const key = entry.ticket.key;
    const note = entry.mergeNote ?? mergeNote(entry, now);
    const since = Math.min(...stuck.map(({ url }) => entry.pullHeads?.[url]?.unmergedSince ?? entry.finishedAt ?? now), ...outOfQueue.map((pull) => pull.since));
    return { kind: "not-merging", key, reason: notMergingWords(entry, stuck, outOfQueue), since, act: note === null ? respondAct(entry, " to start a round on it") : `no board action: ${note}` };
  });
}

/**
 * Whether an open pull request of a finished run is approved and stuck: out of the merge queue past the limit, or held behind a cancelled run the board stopped rerunning (A11-403). PURE.
 * @param entry the card of a finished run
 * @param url the address of one of its open pull requests
 * @param now the current time in ms
 */
function isStuckPull(entry: ViewEntry, url: string, now: number): boolean {
  const head = entry.pullHeads?.[url];
  if (head === undefined || !(head.review === "approved" || head.approved)) return false;
  const isUnmergedLong = head.unmergedSince !== undefined && now - head.unmergedSince > STUCK_MINUTES * MINUTE_MS;
  return isUnmergedLong || entry.cancelledRerunStopped?.[url] !== undefined;
}

/**
 * The words for the pull requests found the old way, the card's when it has them, joined to the out-of-queue words for each found only the new way (A11-481), so one pull request is named once. PURE.
 * @param entry the card of the finished run
 * @param stuck the open pull requests found stuck
 * @param outOfQueue the pull requests found out of the merge queue, only the new way
 */
function notMergingWords(entry: ViewEntry, stuck: ReturnType<typeof openPulls>, outOfQueue: readonly OutOfQueuePull[]): string {
  const found = stuck.length === 0 ? [] : [cancelledStopNote(entry) ?? notMergingLine(entry) ?? stuck.map(({ url }) => `${pullLabel(url)} is approved and not merging`).join("; ")];
  return [...found, ...outOfQueue.map(outOfQueueWords)].join("; ");
}

/**
 * Each run that crashed and whose ticket is not done, with no run of its ticket at work, and the queued tickets it holds, in `crashedHoldsNote`'s words. PURE.
 * @param entries the view entries of the board's queue
 * @param now the current time in ms
 */
function crashedItems(entries: readonly ViewEntry[], now: number): AttentionItem[] {
  const crashed = entries.filter((entry) => entry.outcome?.kind === "crashed" && !ENDED_TICKET.has(entry.trackerState ?? "") && crashedRunOf(entry.ticket.key, entries) === entry);
  return crashed.map((entry) => {
    const key = entry.ticket.key;
    const waiting = entries.filter((other) => other.phase === "queued" && waitsOn(other, entries).some((blocker) => blocker.key === key)).map((other) => other.ticket.key);
    const held = crashedHoldsNote(entry, waiting, now);
    const reason = held ?? `${key} crashed${entry.outcome?.reason ? `: ${entry.outcome.reason}` : ""}`;
    return { kind: "crashed", key, reason, since: entry.finishedAt ?? null, act: `retry(key: "${key}")` };
  });
}

/** Does the card of `entry`, a run not finished, show a trust dialog the board's pre-trust should have prevented (A11-511, `trust-defect.ts`)? PURE. */
const isShowingTrustDefect = (entry: ViewEntry): boolean => entry.phase !== "finished" && entry.prompt !== undefined && isDefectSentence(entry.prompt);

/**
 * Each of `entries` whose card reads Needs you, at `now`, on a trust dialog for a folder the board made: a defect of the board's pre-trust (A11-511), listed once, here and not as
 * `needs-you`. It is still a person's answer to give. PURE.
 */
function trustDefectItems(entries: readonly ViewEntry[], now: number): AttentionItem[] {
  return entries.filter((entry) => runStatus(entry, entries) === "needs-you" && isShowingTrustDefect(entry)).map((entry) => {
    const key = entry.ticket.key;
    const said = namedAtDialog(entry, reasonOf(entry, now).line ?? entry.prompt ?? "");
    const act = `${paneShows(entry)}a person answers the dialog${answersWith(entry)}, and the board's pre-trust (claude-trust.ts) is at fault`;
    return { kind: "trust-defect", key, reason: `${said}${paneWords(entry)}`, since: entry.finishedAt ?? null, act };
  });
}

/**
 * Each run whose card reads Needs you, with the card's line, the question one click away, and the pane a running one shows its dialog in; a trust defect is listed as its own kind instead. PURE.
 * @param entries the view entries of the board's queue
 * @param now the current time in ms
 */
function needsYouItems(entries: readonly ViewEntry[], now: number): AttentionItem[] {
  return entries.filter((entry) => runStatus(entry, entries) === "needs-you" && !isShowingTrustDefect(entry)).map((entry) => {
    const { line, question } = reasonOf(entry, now);
    const remaining = remainderBehind(entry, line);
    const key = entry.ticket.key;
    const said = `${namedAtDialog(entry, line ?? entry.outcome?.reason ?? entry.prompt ?? "the run asks a person")}${remaining === null ? "" : `. What remains is step ${remaining.step} of ${remaining.of}: ${QUEUE_ACT(key)} starts it`}`;
    const reason = `${question === null ? said : `${said}; question: ${question}`}${paneWords(entry)}`;
    const unread = unreadStop(entry);
    if (unread !== null) return { kind: "needs-you", key, reason, since: unread.since, act: unreadAct(key) };
    return { kind: "needs-you", key, reason, since: entry.finishedAt ?? null, act: remaining === null ? needsYouAct(entry) : QUEUE_ACT(key) };
  });
}

/** The failed or overdue read of its merged pull requests' declaration that has `entry` in the lane (HEY-408), or null when something else does. PURE. */
const unreadStop = (entry: ViewEntry): NonNullable<ViewEntry["declarationUnread"]> | null => (isDeclarationUnread(entry) && !hasOwnReason(entry) ? (entry.declarationUnread ?? null) : null);

/** What acts on the run `key`, whose declaration could not be read: no new run, since its work has merged and the read is tried again by itself. PURE. */
const unreadAct = (key: string): string => `no run is needed: the board reads it again at every refresh; mend what stops the read, or dismiss(key: "${key}", confirm: true) once nothing is left for the run`;

/** `said` of the run `entry`, naming its escalation item as its card does (HEY-136) while it waits at a dialog, whose words reach here unnamed. PURE. */
const namedAtDialog = (entry: ViewEntry, said: string): string => (entry.waiting === true ? namingItsStop(entry, said) : said);

/** The tool call that starts the plan step the finished run `key` left: `queue` queues it, where `retry` would only make the run's pull requests again (HEY-106). */
const QUEUE_ACT = (key: string): string => `queue(keys: ["${key}"])`;

/** The plan step that remains behind the card's `line` for `entry`, when that line is the stall of a merged partial pull request (`stalledAfterMerge`) and the plan still has a step after it ({@link remainingStepOf}); else null. A parked run is released first, and `queue` starts none. PURE. */
function remainderBehind(entry: ViewEntry, line: string | null): PlanStep | null {
  const stalled = isParked(entry) ? null : stalledAfterMerge(entry);
  return stalled !== null && line?.includes(stalled) === true ? remainingStepOf(entry) : null;
}

/**
 * What acts on a run that reads Needs you: a dialog is read with `pane` and answered with `pane_input` (HEY-5) or in its terminal, while the run holds a workspace (A11-479); a merge note is a person's; anything else is answered on the ticket and the run sent back to work. PURE.
 * @param entry the card of the run that reads Needs you
 */
function needsYouAct(entry: ViewEntry): string {
  if (entry.phase !== "finished") return `${paneShows(entry)}answer the dialog${answersWith(entry)}`;
  if (entry.mergeNote !== undefined) return "no board action: a person merges it, or decides why it is not merging";
  const key = entry.ticket.key;
  if (entry.handedBack !== undefined && idlePassOf(entry) !== null) return `${QUEUE_ACT(key)} starts the next pass; or close the ticket if the loop is done`;
  return decideThenAct(entry);
}

/** What acts on `entry`, a finished run that asks a person: the calls the board takes in its present state ({@link startCallsOf}), and Dismiss while it has no open pull request, which the tool refuses. PURE. */
function decideThenAct(entry: ViewEntry): string {
  const calls = startCallsOf(entry);
  const dismiss = openPulls(entry).length === 0 ? `dismiss(key: "${entry.ticket.key}", confirm: true) once nothing is left for the run` : null;
  if (calls.length === 0) return dismiss ?? "no board action: a person decides on its pull request";
  const start = `record the person's decision in the ticket's Decisions, then ${calls.join(" or ")}`;
  return dismiss === null ? start : `${start}; or ${dismiss}`;
}

/** How the dialog of `entry`, a run not finished, is answered: with `pane_input` or in the run's terminal while it holds a workspace (HEY-5), else in the terminal. PURE. */
const answersWith = (entry: ViewEntry): string =>
  (entry.workspace === undefined ? " in the run's terminal" : ` with pane_input(key: "${entry.ticket.key}", choice: "<its words>", confirm: true) or in the run's terminal`);

/** Where the dialog of `entry`, a run not finished, can be read: `pane(key: …) shows it; ` while the run holds a workspace (A11-479), else nothing. PURE. */
const paneShows = (entry: ViewEntry): string => (entry.workspace === undefined ? "" : `pane(key: "${entry.ticket.key}") shows it; `);
