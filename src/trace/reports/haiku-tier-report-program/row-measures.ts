/**
 * One closed row's figures, from the store's events.
 */

import { HAIKU_MODEL_ID } from "../../../worker-profile.ts";
import type { TraceEvent } from "../../store.ts";
import { eventsForRow } from "../../store/subjects/events-for-row.ts";
import type { ClosedRow, PullOutcome, PullRequestRef, RowMeasures, Spend } from "../haiku-tier-report.types.ts";

export const EFFORT_MIXED = "mixed";

export const EFFORT_UNKNOWN = "unknown";

/** One closed row's figures. `events` must already be repriced.
 * @param row the closed row
 * @param events the store's events, already repriced
 */
export function measuresOf(row: ClosedRow, events: TraceEvent[]): RowMeasures {
  const about = eventsForRow(events, { rows: [row.number], prs: [] });
  const turns = about.filter((event) => event.kind === "turn");
  const oversize = turns.filter((turn) => turn.model?.startsWith(HAIKU_MODEL_ID) && turn.costUsd === undefined).length;
  return { number: row.number, haiku: row.haiku, ...pullOutcome(events, row.pr),
    compactions: mostCompactions(about), oversize, turns: turns.length, ...spend(turns), effort: effortOfTurns(turns) };
}

/**
 * What a pull request's store events say of its merge: whether it merged, and how many `CHANGES_REQUESTED` reviews it took. This is the whole of "first-pass merge" (merged, and no
 * rejection), kept here once so the other readings of it (`route-guard.ts`) use this definition and not a copy. `null` is a row with no pull request, which has not merged.
 * A comment is not a verdict, so only a `CHANGES_REQUESTED` review counts as a rejection.
 * @param events the store's events, of every kind
 * @param pr the pull request's repository and number, or `null` for a row with none
 */
export function pullOutcome(events: TraceEvent[], pr: PullRequestRef | null): PullOutcome {
  const pull = pr === null ? [] : pullEvents(events, pr);
  return { merged: pull.some((event) => event.kind === "merged"),
    rejections: pull.filter((event) => event.kind === "reviewed" && event.state === "CHANGES_REQUESTED").length };
}

/** The reviews and merge of one pull request, from the store's `github` events (their ids carry the repository, so another repository's pull request of the same number is not read).
 * @param events the store's events, of every kind
 * @param pr the pull request's repository and number
 * @param pr.repo the repository the pull request is in
 * @param pr.number the pull request's number
 */
function pullEvents(events: TraceEvent[], pr: PullRequestRef): TraceEvent[] {
  const prefix = `gh:${pr.repo}#${pr.number}:`;
  return events.filter((event) => event.source === "github" && event.id.startsWith(prefix));
}

/** The effort a row's turns ran at: their one value, `mixed` when they differ, `unknown` when none names one (a turn that names none is not a vote for any value).
 * @param turns the row's turns
 */
export function effortOfTurns(turns: TraceEvent[]): string {
  const named = new Set(turns.map((turn) => turn.effort).filter((effort): effort is string => typeof effort === "string" && effort !== ""));
  if (named.size === 0) return EFFORT_UNKNOWN;
  return named.size === 1 ? [...named][0] : EFFORT_MIXED;
}

/** A row's spend: the cost of its priced turns, and how many turns have no price. A row with an unpriced turn is a floor, since its cost leaves that turn out.
 * @param turns the row's turns
 */
function spend(turns: TraceEvent[]): Spend {
  const priced = turns.filter((turn) => typeof turn.costUsd === "number");
  return { costUsd: priced.reduce((sum, turn) => sum + (turn.costUsd as number), 0), unpriced: turns.length - priced.length };
}

/** The most compactions any ONE session of the row took.
 * @param rowEvents the row's events
 */
function mostCompactions(rowEvents: TraceEvent[]): number {
  const perSession = new Map<string, number>();
  const compactions = rowEvents.filter((event) => event.kind === "compaction");
  for (const compaction of compactions) perSession.set(compaction.session, (perSession.get(compaction.session) ?? 0) + 1);
  return Math.max(0, ...perSession.values());
}
