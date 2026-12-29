/**
 * The pull requests opened, merged and closed unmerged in a window, each list read as whole or refused.
 */

import { presentFields } from "../../lib/received.ts";
import { everyItemShaped } from "../../lib/shaped.ts";
import { REPO } from "../../project/project-identity.ts";
import { asListJson, readRowsSince, sincePageSize } from "../../ticket-port/rows-since.ts";
import type { GhRun } from "../checkout-commands.types.ts";
import type { ListingDependencies, PullRow } from "./pull-windows.types.ts";

/** A window of more rows than this is refused rather than read as whole, because a partial listing read as the whole is worse than a refusal.
 *
 * It must stay a whole number of pages, since the connection reads pages of sincePageSize().
 */
export const PR_WINDOW_LIMIT = 500;

/**
 * PRs opened in the window, by `createdAt`.
 *
 * @param since the window's start, as an ISO date/time
 * @param deps the listing reader
 * @param deps.run the gh listing, handed in
 */
export function prsOpened(since: string, { run }: ListingDependencies = {}) { return prsBy("created", since, run); }

/**
 * A connection is read rather than a GitHub search, because a connection cannot filter by merged or closed. The
 * window is read by createdAt (for created) or updatedAt (the others), and each row is kept by its own time.
 * `closed` reads the CLOSED state alone, since GitHub's closed filter also returns merged pull requests.
 *
 * @param qualifier which list to read: created, merged or closed
 * @param since the window's start, as an ISO date/time
 * @param run the gh call, required: a defaulted one would be a live gh call from a test suite
 */
function prsBy(qualifier: "created" | "merged" | "closed", since: string, run: GhRun | undefined): PullRow[] {
  refuseWithoutRun(qualifier, run);
  const select = "number title createdAt mergedAt closedAt mergeCommit{oid} files(first:100){nodes{path additions deletions}}";
  const states = { created: ["OPEN", "CLOSED", "MERGED"], merged: ["MERGED"], closed: ["CLOSED"] } as const;
  const field = { created: "createdAt", merged: "mergedAt", closed: "closedAt" } as const;
  const from = Date.parse(since);
  const read = readRowsSince({ run, ask: { kind: "pullRequests", states: states[qualifier], repo: REPO, select, since,
    orderBy: qualifier === "created" ? "CREATED_AT" : "UPDATED_AT", maxPages: PR_WINDOW_LIMIT / sincePageSize() } });
  const listed = everyItemShaped<PullRow>(read, `the ${qualifier} pull requests of ${REPO}`).map((row) => presentFields<PullRow>(asListJson(row)));
  return listed.filter((pr) => Date.parse(pr[field[qualifier]] ?? "") >= from);
}

function refuseWithoutRun(qualifier: "created" | "merged" | "closed", run: GhRun | undefined): asserts run is GhRun {
  if (typeof run !== "function") {
    throw new TypeError(`board-data: prsBy("${qualifier}") needs a run -- it is required, because a defaulted one is `
      + "a live `gh` call (#1407: conflict-metrics.test.ts reached it on every local run).");
  }
}

/**
 * PRs merged in the window, by `mergedAt`.
 *
 * @param since the window's start, as an ISO date/time
 * @param deps the listing reader
 * @param deps.run the gh listing, handed in
 */
export function prsMerged(since: string, { run }: ListingDependencies = {}) { return prsBy("merged", since, run); }

/**
 * PRs closed without merging in the window. `closed` also returns merged PRs, since GitHub sets closedAt on a
 * merge too, so this keeps only the ones a merge date does not explain.
 *
 * @param since the window's start, as an ISO date/time
 * @param deps the listing reader
 * @param deps.run the gh listing, handed in
 */
export function prsClosedUnmerged(since: string, { run }: ListingDependencies = {}) {
  return prsBy("closed", since, run).filter((pr) => !pr.mergedAt);
}
