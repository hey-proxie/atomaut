/** The keys that name a row or a pull request in the store's events: a row is `row <n>`, a pull request is its repository and number. */
import type { TraceEvent } from "../store.ts";
import { type PullRequest, rowsClosedBy } from "../../readings/wakes-per-row.ts";
import type { Keys, SubjectsOfEvent } from "./pull-keys.types.ts";

/**
 * The pull request's key, whatever repository it is in.
 * @param keys the repository and organization the keys are read in
 * @param repository the store's short name of the pull request's repository, `null` for the primary
 * @param number the pull request's number
 */
export const prKey = (keys: Keys, repository: string | null, number: number) => `${repository === null ? keys.rowRepo : `${keys.org}/${repository}`}#${number}`;

export const UNATTRIBUTABLE = /^(unnamed|codex):/;

/**
 * A standing lead: not a spawned worker or reviewer, which belong to one row or pull request.
 * @param session the session's name
 */
export const isStanding = (session: string) => !/^(worker|reviewer)-/.test(session) && !UNATTRIBUTABLE.test(session);

/**
 * The rows and pull requests a subject names, as keys that cannot be mistaken for one another.
 * @param named the event or subject naming rows and pull requests
 * @param keys the repository and rows the keys are read in
 */
export const subjectKeys = (named: Partial<TraceEvent>, keys: Keys) => [
  ...[named.row, ...(named.rows ?? [])].filter((row) => typeof row === "number").map((row) => `row ${row}`),
  ...[named.pr, ...(named.prs ?? [])].filter((pr) => typeof pr === "number").map((pr) => prKey(keys, named.repo ?? null, pr)),
];

/**
 * The rows an event names, and the pull requests it names that close no known row. A `touched` write counts only for a turn: a wake names its subject by the order.
 * @param event the turn, wake or other event that names rows
 * @param keys the repository and the rows each pull request closes
 */
export function subjectsOfEvent(event: TraceEvent, keys: Keys): SubjectsOfEvent {
  const rows = new Set([event.row, ...(event.rows ?? []), ...(event.touchedRows ?? [])].filter((row) => typeof row === "number"));
  const named = [event.pr, ...(event.prs ?? [])].filter((pr) => typeof pr === "number").map((pr) => prKey(keys, event.repo, pr));
  named.push(...(event.touchedPrs ?? []).map((pr) => prKey(keys, null, pr)));
  const closedRows = named.flatMap((key) => keys.prRows.get(key) ?? []);
  const isResolved = rows.size > 0 || closedRows.length > 0;
  for (const row of closedRows) rows.add(row);
  return { rows: [...rows].toSorted((a, b) => a - b), unresolved: named.length > 0 && !isResolved };
}

/**
 * Pull request key -> the rows its body closes (a pull request that closes none is not in it).
 * @param pulls the pull requests to read
 * @param rowRepository the primary repository, `org/name`
 */
export function prRowsOf(pulls: PullRequest[], rowRepository: string): Map<string, number[]> {
  const closing = pulls.map((pull) => ([`${pull.repo}#${pull.number}`, rowsClosedBy(pull.body ?? "", rowRepository)] as [string, number[]]));
  return new Map(closing.filter(([, rows]) => rows.length > 0));
}
