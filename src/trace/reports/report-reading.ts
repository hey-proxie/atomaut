/**
 * What a report reads of the store through its index, once the ingest has written it: GitHub's events are added, and the lines the report prints are asked for.
 */
import { mergedRows, type PullRequest, rowsClosedBy } from "../../readings/wakes-per-row.ts";
import { readGithubEvents } from "../github-reads/github-events.ts";
import { readGithubOf } from "../github-reads/trace-github-reading.ts";
import { openTraceIndex } from "../store.ts";
import { eachStoredEvent, eventsAbout, eventsOfKinds, mapEvents } from "../store/report-queries.ts";
import type { Subjects } from "../store/report-queries.types.ts";
import { eventsForRow } from "../store/subjects/events-for-row.ts";
import type { TraceIndex } from "../store/trace-index.types.ts";
import type { TimeWindow } from "./map.types.ts";
import type { ReportSelection, RowStoreRead, SourcesStoreRead } from "./report-reading.types.ts";
import { countHeld, emptyHeldTotals } from "./trace-row-report/held-totals.ts";
import type { HeldTotals } from "./trace-row-report/held-totals.types.ts";

/** The aggregate reads from `index` every event but the calls and the exporter's requests, of any time. */
export const ofAggregate: ReportSelection = (index) => eventsOfKinds(index);

/** The map reads from `index` what is about the rows of `rowRepo` that `pulls` merged in its `window`. */
export const ofMap: ReportSelection = (index, { pulls, rowRepo, window }) => mapEvents(index, mapSubjects(pulls, rowRepo, window));

/**
 * What the map asks the store for: the rows merged in the window, before any filter narrows them (the page lists what can be filtered on), and every listed pull request that closes one of them.
 * @param pulls the merged pull requests listed
 * @param rowRepository the repository of the rows, as owner/name
 * @param window the window the merged rows are in
 * @returns the rows and pull requests
 */
export function mapSubjects(pulls: PullRequest[], rowRepository: string, window: TimeWindow): Subjects {
  const rows = mergedRows(pulls, window, rowRepository).map((entry) => entry.row);
  const wanted = new Set(rows);
  const prs = pulls.filter((pull) => rowsClosedBy(pull.body, rowRepository).some((row) => wanted.has(row))).map((pull) => pull.number);
  return { rows, prs };
}

/**
 * GitHub read into the store at `storePath` within its budget, then the events `select` asks for.
 * @param reading what GitHub is read for, the store and the events wanted
 * @param reading.storePath the path of the store
 * @param reading.select the events the report prints from
 * @returns the reading of GitHub and the events
 */
export function readSourcesStore({ storePath, select, ...reading }: SourcesStoreRead) {
  using index = openTraceIndex(storePath);
  const github = readGithubOf({ ...reading, index });
  const events = select(index, { pulls: github.pulls, rowRepo: reading.rowRepo, window: { from: reading.since, to: reading.now } });
  return { github, events };
}

/**
 * One row's GitHub events read into the store, then the row's events, and for the text the totals of the whole store.
 * @param reading the store, the rows and pull requests, their repository, the reader and whether the text is printed
 * @param reading.storePath the path of the store
 * @param reading.rows the rows the number is about
 * @param reading.prs the pull requests that close them
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.gh the counting reader of gh api answers
 * @param reading.isText whether the report is printed as text
 * @returns the GitHub counts, the events and the totals
 */
export function readRowStore({ storePath, rows, prs, rowRepo, gh, isText }: RowStoreRead) {
  using index = openTraceIndex(storePath);
  const seen = readGithubEvents({ rows, prs, repo: rowRepo, gh });
  const github = { calls: gh.calls, read: seen.length, added: index.upsert(seen).added };
  const events = eventsForRow(eventsAbout(index, { rows, prs }), { rows, prs });
  return { github, events, held: isText ? heldTotalsInStore(index) : undefined };
}

/** What the footer says of the whole store, counted in one pass over the store of `index` that keeps no event. */
function heldTotalsInStore(index: TraceIndex): HeldTotals {
  let totals = emptyHeldTotals();
  eachStoredEvent(index, (event) => {
    totals = countHeld(totals, event);
  });
  return totals;
}
