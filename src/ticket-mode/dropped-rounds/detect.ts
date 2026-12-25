/**
 * The decision and feedback rounds that were dropped because a pull request of theirs merged, or could not be read as their ticket ended (HEY-305), each as a `round-not-done` signal: pure over the run log.
 *
 * On 2026-12-22 #2603 merged while the round a decision had queued for it waited. The round was dropped, the ticket completed, and nothing said the decision was never met. Derived from the log's `round-dropped` and `merged` events, so a
 * restart loses nothing. A round for red checks, a conflict or the board's own planner stays silent: a merge settles it. So does a Decisions round the reviewer's approval settled (HEY-325).
 *
 * The second source (HEY-348) is a held decision, a change of the Decisions no round could start for, that a merge passed or a dismissal left with no run: from the log's `decision-held`, `merged` and `dismissed` events (`../queue/held-decisions.ts`).
 *
 * @module
 */
import type { BoardSignal } from "../board-signals/store.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { WINDOW_MS } from "../board-filing/ledger.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { heldDecisionsOf } from "../queue/held-decisions.ts";
import type { HeldDecision } from "../queue/held-decisions.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { RoundCause, RunEvent } from "../queue/run-log.types.ts";

/** Where the whole text of what was asked is, for each cause that is a person's or a reviewer's word. */
const WHERE: Partial<Record<RoundCause, (key: string) => string>> = {
  decisions: (key) => `${key}'s Decisions`,
  feedback: () => "the pull request's reviews",
  asked: () => "the pull request's reviews",
};

/** The outcomes of a run that answered what its round was for. */
const ANSWERING: ReadonlySet<string> = new Set(["reviewed", "ready-pr", "done", "checked"]);

const ACT = "do what was asked on a new pull request: the board files a ticket for it (tickets.filing)";

type Round = Extract<RunEvent, { kind: "round" }>;
type Dropped = Extract<RunEvent, { kind: "round-dropped" }>;

/** What a dropped round was to do: the cause, and the first line of what was asked, or null when the log has none. */
type Asked = Readonly<{ cause: RoundCause; reason: string | null }>;

/** The signal of each dropped round and each held decision in `runLog` that left something undone, among those dropped or merged past within the filing ledger's window before `now`. The `entries` of the queue say which runs can still get their round. */
export function droppedRoundSignals(runLog: Readonly<Record<string, readonly RunEvent[]>>, now: number, entries: readonly Entry[] = []): BoardSignal[] {
  return Object.entries(runLog).flatMap(([key, log]) => [...ofDrops(key, log, now), ...ofHeld(key, log, { entry: entries.find(({ ticket }) => ticket.key === key), now })]);
}

/** The signals of the dropped rounds of ticket `key`, whose whole log is `log`, dropped within the filing window before `now`. */
function ofDrops(key: string, log: readonly RunEvent[], now: number): BoardSignal[] {
  return log.flatMap((event, at) => {
    if (event.kind !== "round-dropped" || now - event.at >= WINDOW_MS) return [];
    return signalsOf(key, log.slice(0, at), event);
  });
}

/** The signals of the held decisions in the `log` of ticket `key` that a merge passed. `board` holds the time now and the run's entry, while whose pull requests stay open the open decision is left out: it can still get its round there. */
function ofHeld(key: string, log: readonly RunEvent[], board: Readonly<{ entry: Entry | undefined; now: number }>): BoardSignal[] {
  const { open, passed } = heldDecisionsOf(log);
  const answerable = canStillAnswer(board.entry);
  return [...passed, ...(open === null || answerable ? [] : [open])].flatMap((held) => heldSignal(key, held, board.now));
}

/** Whether the run on `entry`, or else the one its talk session stands in for, still has the mark and a pull request open to get its round on. */
function canStillAnswer(entry: Entry | undefined): boolean {
  const run = entry?.decisionsPending === undefined ? entry?.talkFrom ?? entry : entry;
  return run?.decisionsPending !== undefined && openPulls(run).length > 0;
}

/** The signal of the `held` decision of ticket `key`, dated by the last merge it saw, or else by the dismissal that left a pull request open, or none when neither is in the window before `now`. */
function heldSignal(key: string, held: HeldDecision, now: number): BoardSignal[] {
  const merged = held.merges.at(-1);
  const last = merged ?? held.left;
  if (last === undefined || now - last.at >= WINDOW_MS) return [];
  const reason = `${key}: no round could start for a change of its Decisions (${held.why}), and ${merged === undefined ? `its run was dismissed while ${pullLabel(last.url)} was open` : `${pullLabel(last.url)} merged`}, so what was asked ${held.atWork === true ? "may not be" : "is not"} done${quoted(held.reason)}. The whole text is in ${key}'s Decisions: ${last.url}`;
  return [notDone({ key, reason, since: last.at, target: `${last.url} decisions` })];
}

/** The first line of what was `asked`, as a signal's words quote it: nothing when the log has none. */
const quoted = (asked: string | null): string => (asked === null || asked === "" ? "" : `: "${asked}"`);

/** A `round-not-done` signal of `item`, dated by its `since`, which also ends its target. */
const notDone = (item: Readonly<{ key: string; reason: string; since: number; target: string }>): BoardSignal =>
  ({ kind: "round-not-done", ...item, act: ACT, target: `${item.target} ${new Date(item.since).toISOString()}` });

/** The signal of the `drop` of ticket `key`, whose log `before` it is, or none when a merge settled it, or no pull request merged or went unread. */
function signalsOf(key: string, before: readonly RunEvent[], drop: Dropped): BoardSignal[] {
  if (drop.approved !== undefined) return [];
  const asked = askedOf(before, drop);
  const [merged] = mergedOf(before, drop);
  const url = merged ?? drop.unread?.[0];
  const where = asked === null ? undefined : WHERE[asked.cause];
  if (asked === null || where === undefined || url === undefined) return [];
  const why = merged === undefined ? `its ticket ended while the state of ${pullLabel(url)} could not be read` : `${pullLabel(url)} merged before it ran`;
  const reason = `${key}: the ${asked.cause} round was dropped because ${why}, so what was asked is not done${quoted(asked.reason)}. The whole text is in ${where(key)}: ${url}`;
  return [notDone({ key, reason, since: drop.at, target: `${url} ${asked.cause}` })];
}

/**
 * What a person's or a reviewer's word asked of the dropped round, or null when nothing did. A `drop` that names a cause is judged by it and by the `round` event that queued it, which marks one that answers only checks, a conflict or a queue
 * removal. A round that started and crashed is queued again with no such event and its drop names no cause: then the newest round in the log `before` it that no run answered.
 */
function askedOf(before: readonly RunEvent[], drop: Dropped): Asked | null {
  if (drop.cause === "decisions") return { cause: drop.cause, reason: drop.reason };
  if (drop.cause !== null) return before.findLast(isRound)?.stateOnly === true ? null : { cause: drop.cause, reason: drop.reason };
  const answered = before.findLastIndex((event) => event.kind === "finished" && ANSWERING.has(event.outcome));
  return before.slice(answered + 1).filter(isRound).findLast((round) => round.cause in WHERE && round.stateOnly !== true) ?? null;
}

const isRound = (event: RunEvent): event is Round => event.kind === "round";

/** The pull requests of the dropped round that merged: those the `drop` names, and those the log `before` it saw merge since the last round was queued. */
function mergedOf(before: readonly RunEvent[], drop: Dropped): readonly string[] {
  const queued = before.findLastIndex(isRound);
  const seen = before.slice(queued + 1).flatMap((event) => (event.kind === "merged" ? [event.url] : []));
  return [...(drop.merged ?? []), ...seen];
}
