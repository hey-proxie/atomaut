/**
 * One merged pull request's closing references and the build rows they name.
 * Imports are relative: the close job runs with no install or build.
 */

import type { BuildRow } from "../close-rows-for-merged-pr/verify-row.types.ts";
import { rows } from "../plugins/rows.ts";
import type { ClosingRead, ClosingRowBuild } from "./closing-read.types.ts";
import { gh } from "./code-host-call.ts";

export function readClosingRowsOrNull(number: number, repository: string): ClosingRead | null {
  try {
    return readClosingRows(number, repository);
  } catch (error) {
    console.log(`SWEEP: #${number} CANNOT ASK -- ${Error.isError(error) ? error.message : error}`);
    return null;
  }
}

/**
 * The merged pull request's closing references in one GraphQL lookup, with the build rows of its verify row kept in builds.
 * The labels travel with the lookup, so one lookup carries both what to close and what to strip; reopenedAt lets a row reopened after the merge be skipped.
 * A row whose title was not returned is null, which is "could not read", never "no reading". Throws when the lookup fails; closeOnePr says so.
 * @param number the merged PR's number
 * @param repository the repository as owner/name
 */
function readClosingRows(number: number, repository: string): ClosingRead {
  const pr = rows().closingRowsOfMergedPull({ repo: repository, number, run: gh });
  return {
    issues: pr.rows.map(({ number: row, state, labels, reopenedAt }) => ({ number: row, state, labels, reopenedAt })),
    builds: buildsOfRows(pr.rows),
    sha: pr.mergeSha ?? "unknown",
    prMergedAt: pr.mergedAt,
    headRefName: pr.headRefName,
    prBody: pr.body,
  };
}

function buildsOfRows(closingRows: ClosingRowBuild[]): Map<number, BuildRow | null> {
  const builds = new Map<number, BuildRow | null>();
  for (const row of closingRows) builds.set(row.number, row.build);
  return builds;
}
