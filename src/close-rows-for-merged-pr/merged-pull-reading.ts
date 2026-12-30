/**
 * Reads the merged pull request's closing references, and refuses one whose work did not land on `main`.
 * Imports are relative: the close job runs with no install or build.
 */

import type { MergedPullClosing } from "../plugins/contracts/code-host-rows-closing.types.ts";
import { rows } from "../plugins/rows.ts";
import { REPO } from "../project/project-identity.ts";
import { EXIT } from "./close-rows-exit.ts";
import { gh } from "./code-host-call.ts";
import { exitAfterSweep } from "./sweep-exit.ts";

/**
 * The merge facts of pull request `number` and the rows its closing references name, read in one GraphQL lookup. Exits CANNOT_ASK when the pull request is not merged into `main`,
 * or when the lookup fails.
 * The merged-into-`main` check is made here as well as in the workflow's `if:`, because a manual dispatch takes any pull request number, and a row whose work did not land must not close.
 * The one lookup carries each row's labels and last reopen, so stripping the claim needs no second round trip and reads the row at the instant of the close decision.
 * Only the issues GitHub itself resolved as closing references are returned, never a number named in prose.
 * @param repository the repository the pull request is in
 * @param number the pull request's number
 */
export function readClosingReferences(repository: string, number: string) {
  try {
    return closingReferencesOf(repository, number, rows().mergedPullClosingOf({ repo: repository, number, run: gh }));
  } catch (error) {
    console.error(`CANNOT ASK: resolving #${number}'s closing references failed -- `
      + `${Error.isError(error) ? error.message : error}`);
    exitAfterSweep(EXIT.CANNOT_ASK);
  }
}

function closingReferencesOf(repository: string, number: string, pr: MergedPullClosing) {
  refuseUnlandedPr(number, pr);
  const issues = pr.closing.filter((i) => (i.repo ?? repository) === REPO).map(({ number: row, state, labels, reopenedAt }) => ({ number: row, state, labels, reopenedAt }));
  return {
    issues,
    sha: pr.mergeSha ?? "unknown",
    prMergedAt: pr.mergedAt,
    headRefName: pr.headRefName,
    prBody: pr.body,
  };
}

function refuseUnlandedPr(number: string, pr: MergedPullClosing): void {
  if (!pr.merged) {
    console.error(`CANNOT ASK: #${number} is not merged -- refusing to close rows for a PR whose work `
      + "may not have landed.");
    exitAfterSweep(EXIT.CANNOT_ASK);
  }
  if (pr.baseRefName === "main") {
    return;
  }

  console.error(`CANNOT ASK: #${number} merged into \`${pr.baseRefName}\`, not \`main\` -- refusing.`);
  exitAfterSweep(EXIT.CANNOT_ASK);
}
