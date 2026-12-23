/**
 * The decision and feedback rounds that were dropped because a pull request of theirs merged, or could not be read as their ticket ended (HEY-305), each as a `round-not-done` signal: pure over the run log.
 *
 * On 2026-12-22 #2603 merged while the round a decision had queued for it waited. The round was dropped, the ticket completed, and nothing said the decision was never met. Derived from the log's `round-dropped` and `merged` events, so a
 * restart loses nothing. A round for red checks, a conflict or the board's own planner stays silent: a merge settles it. So does a Decisions round the reviewer's approval settled (HEY-325).
 *
 * @module
 */
import type { BoardSignal } from "../board-signals/store.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { WINDOW_MS } from "../board-filing/ledger.ts";
import type { RoundCause, RunEvent } from "../queue/run-log.ts";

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

/** The signal of each dropped round in `runLog` that left something undone, among those dropped within the filing ledger's window before `now`. */
export function droppedRoundSignals(runLog: Readonly<Record<string, readonly RunEvent[]>>, now: number): BoardSignal[] {
  return Object.entries(runLog).flatMap(([key, log]) => log.flatMap((event, at) => {
    if (event.kind !== "round-dropped" || now - event.at >= WINDOW_MS) return [];
    return signalsOf(key, log.slice(0, at), event);
  }));
}

/** The signal of the `drop` of ticket `key`, whose log `before` it is, or none when a merge settled it, or no pull request merged or went unread. */
function signalsOf(key: string, before: readonly RunEvent[], drop: Dropped): BoardSignal[] {
  if (drop.approved !== undefined) return [];
  const asked = askedOf(before, drop);
  const [merged] = mergedOf(before, drop);
  const url = merged ?? drop.unread?.[0];
  const where = asked === null ? undefined : WHERE[asked.cause];
  if (asked === null || where === undefined || url === undefined) return [];
  const words = asked.reason === null || asked.reason === "" ? "" : `: "${asked.reason}"`;
  const why = merged === undefined ? `its ticket ended while the state of ${pullLabel(url)} could not be read` : `${pullLabel(url)} merged before it ran`;
  const reason = `${key}: the ${asked.cause} round was dropped because ${why}, so what was asked is not done${words}. The whole text is in ${where(key)}: ${url}`;
  return [{ kind: "round-not-done", key, reason, since: drop.at, act: ACT, target: `${url} ${asked.cause} ${new Date(drop.at).toISOString()}` }];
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
