/**
 * What a trace run reads of GitHub within its call budget, and the validators it keeps for the next run.
 */
import { dirname } from "node:path";

import { mergedRows } from "../../readings/wakes-per-row.ts";
import { eventsOfKinds } from "../store/report-queries.ts";
import type { TraceIndex } from "../store/trace-index.types.ts";
import { readValidators, saveValidators } from "./conditional-github-reads.ts";
import { budgetedGh, meteredGhApi, PACE_GAP_MS, RATE_FLOOR } from "./github-budget.ts";
import { githubEventsOfMerged, githubEventsOfNamed } from "./github-merged-reads.ts";
import { readListings } from "./github-merged-reads/listings.ts";
import { readMoves, readTrackers } from "./github-merged-reads/row-reads.ts";
import type { GithubReadRun, ListingsAndMovesRead, MergedAndNamedRead } from "./trace-github-reading.types.ts";

/**
 * What GitHub is read for, within the call budget: the listings, the moves, the merged and named subjects, and the trackers, with the validators kept for the next run.
 * @param reading the declaration, the repositories, the window, the budget and the store's index
 * @param reading.declaration the project's declaration
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.since the earliest time read
 * @param reading.now the time of the run
 * @param reading.budget the most gh api calls the run may make
 * @param reading.index the store's index
 */
export function readGithubOf({ declaration, rowRepo, since, now, budget, index }: GithubReadRun) {
  const validatorsDirectory = dirname(index.path);
  const heldValidators = readValidators(validatorsDirectory);
  const metered = meteredGhApi({ held: heldValidators, now });
  const gh = budgetedGh({ gh: metered, budget, floor: RATE_FLOOR, gapMs: PACE_GAP_MS });
  const { pulls, openRows, moves } = readListingsAndMoves({ declaration, rowRepo, since, now, budget, gh });
  const { seen, unreadRows, named, added } = readMergedAndNamed({ index, pulls, rowRepo, since, gh, validators: metered.validators });
  const trackerOf = readTrackers({ rows: mergedRows(pulls, { from: since, to: now }, rowRepo).map((entry) => entry.row), rowRepo, declaration, gh });
  saveValidators({ out: validatorsDirectory, held: heldValidators, now });
  const summary = { calls: gh.calls, read: seen.length + named.events.length, added, remaining: { first: metered.first?.remaining, last: metered.rate?.remaining }, stopped: gh.stopped, named: { unread: named.unread.length, failed: named.failed } };
  return { pulls, openRows, unreadRows, summary, moves, trackerOf };
}

/**
 * The listings the run needs before the merged reading: the merged pull requests and the open rows, then the package moves.
 * @param reading the declaration, the repository of the rows, the window, the budget, and the reader
 * @param reading.declaration the project's declaration
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.since the earliest time read
 * @param reading.now the time of the run
 * @param reading.budget the most gh api calls the run may make
 * @param reading.gh the budgeted gh reader
 */
function readListingsAndMoves({ declaration, rowRepo, since, now, budget, gh }: ListingsAndMovesRead) {
  const { pulls, openRows } = readListings({ repos: declaration.code.map((code) => code.repo), rowRepo, window: { from: since, to: now }, gh, budget });
  return { pulls, openRows, moves: readMoves({ rowRepo, code: declaration.code, gh }) };
}

/**
 * The merged rows' events and then the subjects the wakes name, each appended to the store as it is read, so the second reads what the first stored.
 * @param reading the store's index, the pull requests, the repository, the window start, the reader and the validators
 * @param reading.index the store's index
 * @param reading.pulls the merged pull requests
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.since the earliest time read
 * @param reading.gh the budgeted gh reader
 * @param reading.validators the kept validators
 */
function readMergedAndNamed({ index, pulls, rowRepo, since, gh, validators }: MergedAndNamedRead) {
  const { events: seen, unreadRows } = githubEventsOfMerged({ pulls, rowRepo, held: storedOfGithub(index), gh });
  const addedOfMerged = index.upsert(seen).added;
  const named = githubEventsOfNamed({ held: heldForNamed(index, since), since, rowRepo, gh, validators });
  const addedOfNamed = index.upsert(named.events).added;
  return { seen, unreadRows, named, added: addedOfMerged + addedOfNamed };
}

/** What the reading of GitHub settles a subject by: whether the store of `index` holds it filed, merged or closed, at any time. */
export const storedOfGithub = (index: TraceIndex) => eventsOfKinds(index, { kinds: ["filed", "merged", "closed"] });

/** What the named subjects are read from the store of `index`: what settles them, and the wakes since `since` that name them. */
export const heldForNamed = (index: TraceIndex, since: number) => [...storedOfGithub(index), ...eventsOfKinds(index, { kinds: ["wake"], from: since })];
