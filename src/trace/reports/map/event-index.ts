/**
 * The store's events, indexed for the map: each one placed on the rows it belongs to, through the pull requests that close them.
 */
import type { PullRequest } from "../../../readings/wakes-per-row.ts";
import { rowsClosedBy } from "../../../readings/wakes-per-row.ts";
import type { TraceEvent } from "../../store.ts";
import type { ClosedMaps, CloseRowsInput, EventIndex, Keys } from "./event-index.types.ts";

/**
 * The key of pull request `number` in `repo`, or in the row's own repository when `repo` is null (`keys` names it). This repeats `aggregate/`'s placement, which is not exported; the test pins the two to the same dollars per row.
 * @param keys the row repository and the pull requests' keys
 * @param repository the pull request's repository, or null for the row's own
 * @param number the pull request's number
 */
const prKey = (keys: Keys, repository: string | null, number: number) => `${repository === null ? keys.rowRepo : `${keys.org}/${repository}`}#${number}`;
const isNumber = (value: unknown): value is number => typeof value === "number";

export function keysOf(pulls: PullRequest[], rowRepository: string): Keys {
  const maps: ClosedMaps = { prRows: new Map(), rowPrs: new Map() };
  for (const pull of pulls) {
    const closedRows = rowsClosedBy(pull.body ?? "", rowRepository);
    closeRows({ maps, key: `${pull.repo}#${pull.number}`, rows: closedRows });
  }
  return { rowRepo: rowRepository, org: rowRepository.split("/", 1)[0], prRows: maps.prRows, rowPrs: maps.rowPrs };
}

/**
 * Records that the pull request `key` closes each of `rows`, both ways: from the pull request to its rows, and from each row to its pull requests.
 * @param options the two maps, the pull request key and the rows it closes
 * @param options.maps the rows of each pull request, and the pull requests of each row
 * @param options.key the pull request key
 * @param options.rows the rows the pull request closes
 */
function closeRows({ maps, key, rows }: CloseRowsInput) {
  for (const row of rows) {
    maps.prRows.set(key, [...(maps.prRows.get(key) ?? []), row]);
    maps.rowPrs.set(row, [...(maps.rowPrs.get(row) ?? []), key]);
  }
}

/**
 * Every index the map reads, in one pass over `events`, each list in time order, with the rows of each event placed by `keys`.
 */
export function indexEvents(events: TraceEvent[], keys: Keys) {
  const sorted = events.toSorted((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const index: EventIndex = { turns: new Map(), wakes: new Map(), compactions: new Map(), ofPr: new Map(), ofRow: new Map(), bySession: new Map() };
  for (const event of sorted) indexEvent(index, event, keys);
  return index;
}

function indexEvent(index: EventIndex, event: TraceEvent, keys: Keys) {
  if (event.kind === "turn") pushTo(index.bySession, event.session, event);
  if (event.source === "github") {
    if (typeof event.pr === "number") pushTo(index.ofPr, prKey(keys, event.repo, event.pr), event);
    else if (typeof event.row === "number") pushTo(index.ofRow, event.row, event);
    return;
  }
  const target = { turn: index.turns, wake: index.wakes, compaction: index.compactions }[event.kind as "turn"];
  if (target) for (const row of rowsOf(event, keys)) pushTo(target, row, event);
}

function rowsOf(event: TraceEvent, keys: Keys): number[] {
  const rows = new Set([event.row, ...(event.rows ?? []), ...(event.touchedRows ?? [])].filter(isNumber));
  const named = [event.pr, ...(event.prs ?? [])].filter(isNumber).map((pr) => prKey(keys, event.repo, pr));
  named.push(...(event.touchedPrs ?? []).map((pr) => prKey(keys, null, pr)));
  for (const key of named) {
    const closedRows = keys.prRows.get(key) ?? [];
    for (const row of closedRows) rows.add(row);
  }
  return [...rows];
}

function pushTo<T>(map: Map<number | string, T[]>, key: number | string, value: T) {
  map.set(key, [...(map.get(key) ?? []), value]);
}
