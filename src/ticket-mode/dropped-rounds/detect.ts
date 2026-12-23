/**
 * The decision and feedback rounds that were dropped because a pull request of theirs merged (HEY-305), each as a `round-not-done` signal: pure over the run log.
 *
 * On 2026-12-22 #2603 merged while the round a decision had queued for it waited. The round was dropped, the ticket completed, and nothing said the decision was never met. Derived from the log's `round-dropped` and `merged` events, so a
 * restart loses nothing. A round for red checks, a conflict or the board's own planner stays silent: a merge settles it.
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

/** The signal of the `drop` of ticket `key`, whose log `before` it is, or none when a merge settled it or no pull request merged. */
function signalsOf(key: string, before: readonly RunEvent[], drop: Dropped): BoardSignal[] {
  const asked = askedOf(before, drop);
  const [url] = mergedOf(before, drop);
  const where = asked === null ? undefined : WHERE[asked.cause];
  if (asked === null || where === undefined || url === undefined) return [];
  const words = asked.reason === null || asked.reason === "" ? "" : `: "${asked.reason}"`;
  const reason = `${key}: the ${asked.cause} round was dropped because ${pullLabel(url)} merged before it ran, so what was asked is not done${words}. The whole text is in ${where(key)}: ${url}`;
  return [{ kind: "round-not-done", key, reason, since: drop.at, act: ACT, target: `${url} ${asked.cause} ${new Date(drop.at).toISOString()}` }];
}

/**
 * The newest round in the log `before` the drop that no run answered and that a person's or a reviewer's word queued, else what the `drop` itself says. A round that started and crashed is queued again with no `round` event, and its drop names no cause.
 */
function askedOf(before: readonly RunEvent[], drop: Dropped): Asked | null {
  if (drop.cause !== null && drop.cause in WHERE) return { cause: drop.cause, reason: drop.reason };
  const answered = before.findLastIndex((event) => event.kind === "finished" && ANSWERING.has(event.outcome));
  const round = before.slice(answered + 1).findLast((event): event is Round => event.kind === "round" && event.cause in WHERE);
  return round ?? null;
}

/** The pull requests of the dropped round that merged: those the `drop` names, and those the log `before` it saw merge since the last round was queued. */
function mergedOf(before: readonly RunEvent[], drop: Dropped): readonly string[] {
  const queued = before.findLastIndex((event) => event.kind === "round");
  const seen = before.slice(queued + 1).flatMap((event) => (event.kind === "merged" ? [event.url] : []));
  return [...(drop.merged ?? []), ...seen];
}
