// @ts-check
/**
 * What a stall is (A11-552): a run of the board that is not finished, or is finished between passes of a repeating plan step (HEY-140: no pull request of it is open and no card asks for it, so nothing else would say it went quiet), or an open pull request, that has had no new event for longer than its kind's stall timeout, WHATEVER THE CAUSE. PURE.
 *
 * On 2026-12-05 four stalls each sat for 10 hours or more (an approval deadlock, a fixture pull request in live state, #5755 and a session ask), and each needed a detector of its own. This asks the one general question those share: how
 * long since anything happened? It keys on the time since the last event and on nothing else, so a stall of a shape no detector knows is listed too. Specific detectors keep priority: what another item already explains is left out
 * (`isExplainedBy`), so one stall is listed once. A queued run held by a ticket or by files is waiting its turn, not stalled (HEY-113): what holds it is a target of its own, so the stall is reported once, at the root.
 */
import type { BoardSignal } from "../board-signals/store.types.ts";
import { overlapWait } from "../board-view/file-holds/overlap-hold.ts";
import { reservedBy } from "../board-view/file-holds/overlap-reserve.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { roundKeptFor } from "../board-view/pull-reviews/open-pull-rounds.ts";
import { waitsOn } from "../board-view/pull-status-and-notes/status-and-holds.ts";
import { isAwaitingNextPass } from "../board-view/steps/plan-steps/after-merge.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { deadlineOf } from "../board-view/waits/wait-deadline.ts";
import { respondRefusal } from "../queue/person-actions/queue-respond-refusal.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { slotsHeld } from "../queue/queue-transitions.ts";
import { logOf } from "../queue/run-log.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import { queueToContinue } from "../queue/steps/queue-next-step.ts";
import { blockersFailureNote } from "../queue/waits/start-reads.ts";
import { heldRepositoryOf } from "../repo-holds/holds.ts";
import type { LastEvent, Limit, Named, PullTarget, RunReading, StallReads } from "./detect.types.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

/** The kinds of item that name a run or a pull request and say nothing of why it went quiet. */
const EXPLAINS_NO_STALL: ReadonlySet<string> = new Set(["stalled", "run-frozen"]);

/**
 * Whether `others`, the items that are not stalls, already explain a stall of `target`: a pull request's address is explained by an item that has it as its `target` or names its label in its reason, and a run's ticket key by an
 * item about that key. A stalled item never explains another stalled item, and a `run-frozen` item explains none (HEY-143): the sweep leaves a frozen run out before any item of it could (`sweep.ts`), and its item says nothing of why a pull request went quiet. PURE.
 * @param target the address of a pull request, or the key of a run's ticket
 * @param others the items of the list, or the board's other signals
 */
export function isExplainedBy(target: string, others: readonly Named[]): boolean {
  const isPull = target.startsWith("https://");
  return others.some((other) => !EXPLAINS_NO_STALL.has(other.kind) && (isPull ? other.target === target || isNamedIn(other.reason, target) : other.key === target));
}

/**
 * The `stalled` signal of `pull`, or null when its last event is not older than the timeout `limit` names. The signal's target is its address; what acts on it is a round on its ticket when one holds it, else a person's comment, a
 * close, or a ticket for it. PURE.
 * @param pull the pull request, its holder and its last event
 * @param limit the time now and the pull requests' timeout in hours
 */
export function pullStall(pull: PullTarget, limit: Limit): BoardSignal | null {
  if (!isPast(pull.last, limit)) return null;
  return { kind: "stalled", key: pull.holder?.ticket.key ?? null, target: pull.url, reason: stalledReason(pullLabel(pull.url), pull.last, limit), since: pull.last.at, act: pullAct(pull) };
}

/**
 * The last event of a pull request, from the host's view of it (`ReviewState.view`): the newer of its `updatedAt` (which moves on a push, a review, a comment and a label) and each check's start and end (`checkEvents`, which the code host's view carries), the rule `lastActivityMs` of
 * the work gate uses. Null when the view has no `updatedAt` that reads as a time: then nothing is known of it. PURE.
 * @param view the host's view of the pull request
 */
export function pullLastEvent(view: Readonly<Record<string, unknown>>): LastEvent | null {
  const updated = timeOf(view.updatedAt);
  if (updated === null) return null;
  const checks = Array.isArray(view.checkEvents) ? (view.checkEvents as readonly Record<string, unknown>[]) : [];
  const events = checks.flatMap(({ name, event, at }) => (typeof at === "number" ? { at, what: `check ${String(name)} ${String(event)}` } : []));
  return newest([{ at: updated, what: "pull request updated" }, ...events]);
}

/**
 * The reading of `entry`, a run, at the time `reads` names: its `stalled` signal when its last event is older than the run timeout, null when it is not stalled, is finished (other than between passes of a repeating step) or is owned (`isOwned`), unknown when its last event cannot
 * be said. The signal's target is its ticket key. PURE.
 * @param entry the run
 * @param reads the queue, the pull requests' last events, the time now and the timeouts
 */
export function runStall(entry: Entry, reads: StallReads): RunReading {
  const isOver = entry.phase === "finished" && !isAwaitingNextPass(entry);
  if (isOver || isOwned(entry, reads)) return { signal: null };
  const last = runLastEvent(entry, reads);
  if (last === null) return "unknown";
  const limit = runLimit(reads);
  if (!isPast(last, limit)) return { signal: null };
  const key = entry.ticket.key;
  return { signal: { kind: "stalled", key, target: key, reason: stalledReason(key, last, limit), since: last.at, act: runAct(entry) } };
}

/**
 * The last event of `entry` at the time `reads` names, or null when it cannot be said because a pull request of it could not be read. It is the newest of: the last entry of the run's log (`logOf`); when it was queued, started, last
 * wrote a `working` note and was last sent the board's resume prompt; for a running run its pane ({@link paneStamp}); and the last event of each of its open pull
 * requests. PURE.
 * @param entry the run
 * @param reads the queue, the pull requests' last events and the time now
 */
export function runLastEvent(entry: Entry, reads: StallReads): LastEvent | null {
  const logged = logOf(reads.queue, entry.ticket.key).at(-1);
  const pulls = openPulls(entry).flatMap(({ url }) => (reads.pulls.has(url) ? [reads.pulls.get(url) ?? null] : []));
  if (pulls.includes(null)) return null;
  return newest([...stampsOf(entry, logged, reads), ...pulls.filter((event): event is LastEvent => event !== null)]);
}

/**
 * Whether `reason` names the pull request at `url` by its label (`owner/repo #12`), and not another whose number it starts (`#123`). PURE.
 * @param reason the words of an item
 * @param url the pull request's address
 */
function isNamedIn(reason: string, url: string): boolean {
  const label = pullLabel(url);
  for (let from = reason.indexOf(label); from !== -1; from = reason.indexOf(label, from + 1)) {
    if (!/[0-9]/.test(reason[from + label.length] ?? "")) return true;
  }
  return false;
}

/** Whether `last` is older than the timeout `limit` names at its time now: stalled only once longer than the timeout. PURE. */
const isPast = (last: LastEvent, limit: Limit): boolean => limit.now - last.at > limit.hours * HOUR_MS;

/** The limit for a run at the time `reads` names: its kind's timeout. PURE. */
const runLimit = (reads: StallReads): Limit => ({ now: reads.now, hours: reads.timeouts.run });

/**
 * The first words of a stalled item, up to the last event: `<label> has had no new event for 4 h 0 min (stall timeout 3 h): last <what> at <hh:mm>Z`. PURE.
 * @param label what the item is about: a run's ticket key, or a pull request's label
 * @param last its last event
 * @param limit the time now and the timeout in hours
 */
const stalledReason = (label: string, last: LastEvent, limit: Limit): string =>
  `${label} has had no new event for ${ageWords(limit.now - last.at)} (stall timeout ${limit.hours} h): last ${last.what} at ${new Date(last.at).toISOString().slice(11, 16)}Z`;

/**
 * What acts on a stalled pull request: with no run holding it, a person's comment, a close or a ticket for it; else a round on the holder's ticket, or the board's own refusal of Respond where it would refuse one (HEY-519). PURE.
 * @param pull the pull request, its holder and its last event
 */
function pullAct(pull: PullTarget): string {
  const { url, holder } = pull;
  if (holder === null) return `no board action: comment on it, close it with close_pr(pull: "${url}"), or file a ticket for it with file_ticket`;
  const { key } = holder.ticket;
  const readAsOpen = [{ repo: "", url }];
  const refusal = respondRefusal(key, { ...holder, workspace: undefined }, readAsOpen);
  return refusal === null ? `respond(key: "${key}") to start a round on it` : `no board action: ${refusal}`;
}

/**
 * The time the host printed, in ms, or null when it is no time: the host prints year 1 for a check that has not started or finished, which is no event. PURE.
 * @param value what the host printed
 */
const timeOf = (value: unknown = ""): number | null => {
  const at = Date.parse(String(value));
  return Number.isFinite(at) && at > 0 ? at : null;
};

/** The newest of `events`, the first of those that tie; null for none. PURE. */
const newest = (events: readonly LastEvent[]): LastEvent | null => {
  let last: LastEvent | null = null;
  for (const event of events) {
    if (last === null || event.at > last.at) last = event;
  }
  return last;
};

/**
 * Whether the board itself will act on a run before it is stalled: a run on a wait still ahead ({@link isOnWait}), which the board wakes when it ends, or a queued run that waits its turn: held by a ticket or by files
 * (`isHeldByWait`), one that waits to fit the host (HEY-143) or behind a round that does (HEY-450), one whose repository the board holds (HEY-188: the `repo-held` item is its cause), or while the board holds them all on purpose (`isHeldOnPurpose`). What holds a queued run is a target of its own (a run on the queue gets its own stall, a crashed one its crashed item, a ticket off the board is not
 * the board's to time), so the waiting run is never listed beside it, whatever its holder is doing. PURE.
 * @param entry the run
 * @param reads the queue, the pull requests' last events, the time now and the timeouts
 */
function isOwned(entry: Entry, reads: StallReads): boolean {
  if (entry.competing !== undefined || isOnWait(entry, reads.now)) return true;
  return entry.phase === "queued" && (entry.fitWait !== undefined || roundKeptFor(entry, reads.queue.entries) !== null || isHeldOnPurpose(reads.queue) || isHeldByWait(entry, reads.queue) || heldRepositoryOf(entry, reads.queue) !== undefined);
}

/** Whether the run's wait is still ahead at `now`: the `until` its `working` note gave, or for a waiting note without one, the board's own deadline for it. PURE. */
function isOnWait({ working }: Entry, now: number): boolean {
  if (working === undefined) return false;
  if (working.until !== undefined) return working.until > now;
  return working.waiting === true && deadlineOf(working) > now;
}

/**
 * Whether the queued `entry` is held by a wait on other work, as its card reads `Blocked` for it (`queuedHeld` of the board view): it waits on a ticket that is open (`waitsOn`: not done, not broken by the planner, not stacked on, and
 * never a canceled or duplicate one), or on files, by the overlap with a run that holds its paths or by the reservation of an older queued run (A11-556). A fault is no wait, and stays a target: a plan or blockers that could not be
 * read, and a hold for a session, which has its own item. PURE.
 * @param entry the queued run
 * @param queue the queue the runs are on
 */
export function isHeldByWait(entry: Entry, queue: Queue): boolean {
  const { entries } = queue;
  if (entry.pathsFailure !== undefined || blockersFailureNote(entry) !== null || entry.sessionWait !== undefined) return false;
  return waitsOn(entry, entries).length > 0 || overlapWait(entry, entries) !== null || reservedBy(entry, entries) !== null;
}

/**
 * Whether the board holds every queued run back on purpose: it is paused (`not-starting` lists that), or every slot is taken by a run that starts or works, each of which is a target of its own while it stalls. A queued run behind
 * a full board is waiting its turn, and listed as a stall it would crowd the item list. PURE.
 * @param queue the runs, the number of slots and whether the board is paused
 */
function isHeldOnPurpose(queue: Queue): boolean {
  return queue.paused || slotsHeld(queue) >= queue.max;
}

/**
 * What acts on a stalled run, naming only calls the board takes in its state (HEY-519): a queued one is read on the board and left to start, or removed while no pull request of it is open; a running one with a
 * terminal is looked at, sent on or stopped; one that is starting or has no terminal is stopped; and a finished one between passes, which has no pane and no open pull request, is queued again or dismissed. PURE.
 * No words for a queued or a live run hold `retry(` or `respond(`: the operator offers whatever verb it reads there (`verbOf`, `operator/items.ts`).
 * @param entry the run
 */
function runAct(entry: Entry): string {
  if (entry.phase === "queued") return queuedAct(entry);
  return entry.phase === "finished" ? betweenPassesAct(entry) : liveAct(entry);
}

/** What acts on `entry`, a stalled queued run: the board starts it by itself, and `remove` is refused while a pull request of it is open. PURE. */
function queuedAct(entry: Entry): string {
  const waits = "board_status(detail: true) names what holds it, and the board starts it once it is free";
  if (openPulls(entry).length > 0) return `${waits}; it stays on the queue while its pull request is open`;
  return `${waits}; or remove(key: "${entry.ticket.key}", confirm: true) takes it off the queue`;
}

/** What acts on `entry`, a finished run between passes: Queue where it has something left to start, else only Dismiss. PURE. */
function betweenPassesAct(entry: Entry): string {
  const key = entry.ticket.key;
  const dismiss = `dismiss(key: "${key}", confirm: true) takes it off the board`;
  if (queueToContinue(entry) === null) return `no worker is on its next pass: ${dismiss}`;
  return `no worker is on its next pass: queue(keys: ["${key}"]) starts what remains, or ${dismiss}`;
}

/** What acts on `entry`, a stalled live run: `pane_input` is refused for a run that is starting or holds no workspace, and a text of its for a pane at a dialog, so no text is named for a run the board holds at one. PURE. */
function liveAct(entry: Entry): string {
  const key = entry.ticket.key;
  const stop = `stop(key: "${key}", confirm: true) ends it`;
  if (entry.phase !== "running" || entry.workspace === undefined) return `no terminal is open on it: ${stop}`;
  if (entry.waiting === true) return `pane(key: "${key}") shows the dialog it sits at, which pane_input answers by choice or keys; or ${stop}`;
  return `pane(key: "${key}") shows where it sits; with no dialog there, pane_input(key: "${key}", text: "continue", confirm: true) sends it on, or ${stop}`;
}

/**
 * The moments of a run other than its pull requests, each with its words: its last log entry, when it was queued, started, last wrote a `working` note and was resumed, and its pane. PURE.
 * @param entry the run
 * @param logged the last entry of its log, if it has one
 * @param reads the time now and, where given, each run's newest transcript time
 */
function stampsOf(entry: Entry, logged: RunEvent | undefined, reads: StallReads): LastEvent[] {
  const stamps: readonly (LastEvent | null)[] = [
    logged === undefined ? null : { at: logged.at, what: eventWords(logged) },
    entry.queuedAt === undefined ? null : { at: entry.queuedAt, what: "queued" },
    entry.startedAt === undefined ? null : { at: entry.startedAt, what: "start" },
    entry.working === undefined ? null : { at: entry.working.at, what: "working note" },
    entry.resume === undefined ? null : { at: entry.resume.at, what: "resume prompt" },
    paneStamp(entry, reads),
  ];
  return stamps.filter((stamp): stamp is LastEvent => stamp !== null);
}

/**
 * When a running run's pane last did something, or null when it cannot say: none for a run not running, and none for one at a dialog, whose `needs-you` event has the time. Else when it went idle, as the idle
 * watch or, for a waiting run whose idle clock that watch cleared, its note has it, else when its transcripts last grew (HEY-427), capped at now, else now. PURE but for `reads.transcriptAt`.
 * @param entry the run
 * @param reads the time now and, where given, each run's newest transcript time
 * @param reads.now the time now
 * @param reads.transcriptAt when a run's transcripts last grew
 */
function paneStamp(entry: Entry, { now, transcriptAt }: StallReads): LastEvent | null {
  if (entry.phase !== "running" || entry.waiting === true) return null;
  const waitingSince = entry.working?.waiting === true ? entry.working.idleSince : undefined;
  const idleSince = entry.idleSince ?? waitingSince;
  if (idleSince !== undefined) return { at: idleSince, what: "pane active" };
  const written = transcriptAt?.(entry) ?? null;
  return written === null ? { at: now, what: "pane active" } : { at: Math.min(written, now), what: "transcript entry" };
}

/**
 * A run-log event in words: its kind, and the cause, step or pull request it names where it has one (`round (feedback)`, `pr-opened owner/repo #12`). PURE.
 * @param event one entry of a run's log
 */
export function eventWords(event: RunEvent): string {
  if (event.kind === "round") return `round (${event.cause})`;
  if (event.kind === "requeued") return `requeued (${event.why})`;
  if (event.kind === "finished") return `finished (${event.outcome})`;
  if ("step" in event) return `${event.kind} (${event.step})`;
  if ("url" in event) return `${event.kind} ${pullLabel(event.url)}`;
  return event.kind;
}

/**
 * The words for an age in ms: `4 h 0 min`. PURE.
 * @param ageMs the age
 */
export function ageWords(ageMs: number): string {
  const minutes = Math.floor(ageMs / MINUTE_MS);
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
