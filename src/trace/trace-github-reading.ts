/**
 * What a trace run reads of GitHub within its call budget, and the validators it keeps for the next run.
 */
import { dirname } from "node:path";
import { PACE_GAP_MS, RATE_FLOOR, budgetedGh, meteredGhApi } from "./github-budget.ts";
import { githubEventsOfMerged, githubEventsOfNamed, readListings, readMoves, readTrackers } from "./github-merged-reads.ts";
import { type ProjectDeclaration } from "../project/project-config.ts";
import { type PullRequest, mergedRows } from "../readings/wakes-per-row.ts";
import { appendThroughIndex, openStore } from "./store.ts";
import { readValidators, saveValidators } from "./publish.ts";

/**
 * What GitHub is read for, within the call budget: the listings, the moves, the merged and named subjects, and the trackers, with the validators kept for the next run.
 * @param reading the declaration, the repositories, the window, the budget and the store
 * @param reading.declaration the project's declaration
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.since the earliest time read
 * @param reading.now the time of the run
 * @param reading.budget the most gh api calls the run may make
 * @param reading.storePath the path of the store
 * @param reading.store the open store
 */
export function readGithubOf({ declaration, rowRepo, since, now, budget, storePath, store }: { declaration: ProjectDeclaration; rowRepo: string; since: number; now: number; budget: number; storePath: string; store: ReturnType<typeof openStore>; }) {
  const validatorsDir = dirname(storePath);
  const heldValidators = readValidators(validatorsDir);
  const metered = meteredGhApi({ held: heldValidators, now });
  const gh = budgetedGh({ gh: metered, budget, floor: RATE_FLOOR, gapMs: PACE_GAP_MS });
  const { pulls, openRows, moves } = readListingsAndMoves({ declaration, rowRepo, since, now, budget, gh });
  const { seen, unreadRows, named, added } = readMergedAndNamed({ store, pulls, rowRepo, since, gh, validators: metered.validators });
  const trackerOf = readTrackers({ rows: mergedRows(pulls, { from: since, to: now }, rowRepo).map((entry) => entry.row), rowRepo, declaration, gh });
  saveValidators({ out: validatorsDir, held: heldValidators, now });
  const summary = { calls: gh.calls, read: seen.length + named.events.length, added, remaining: { first: metered.first?.remaining ?? null, last: metered.rate?.remaining ?? null }, stopped: gh.stopped, named: { unread: named.unread.length, failed: named.failed } };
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
function readListingsAndMoves({ declaration, rowRepo, since, now, budget, gh }: { declaration: ProjectDeclaration; rowRepo: string; since: number; now: number; budget: number; gh: ReturnType<typeof budgetedGh>; }) {
  const { pulls, openRows } = readListings({ repos: declaration.code.map((code) => code.repo), rowRepo, window: { from: since, to: now }, gh, budget });
  return { pulls, openRows, moves: readMoves({ rowRepo, code: declaration.code, gh }) };
}

/** The kept validators as the reader reads them: whether a path is unchanged, and forgetting one. */
type KeptValidators = { unchanged: (path: string) => boolean; forget: (path: string) => void; };

/**
 * The merged rows' events and then the subjects the wakes name, each appended to the store as it is read, so the second reads what the first stored.
 * @param reading the store, the pull requests, the repository, the window start, the reader and the validators
 * @param reading.store the open store
 * @param reading.pulls the merged pull requests
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.since the earliest time read
 * @param reading.gh the budgeted gh reader
 * @param reading.validators the kept validators
 */
function readMergedAndNamed({ store, pulls, rowRepo, since, gh, validators }: { store: ReturnType<typeof openStore>; pulls: PullRequest[]; rowRepo: string; since: number; gh: ReturnType<typeof budgetedGh>; validators: KeptValidators; }) {
  const { events: seen, unreadRows } = githubEventsOfMerged({ pulls, rowRepo, held: store.events, gh });
  const addedOfMerged = appendThroughIndex(store, seen).added;
  const named = githubEventsOfNamed({ held: store.events, since, rowRepo, gh, validators });
  const addedOfNamed = appendThroughIndex(store, named.events).added;
  return { seen, unreadRows, named, added: addedOfMerged + addedOfNamed };
}
