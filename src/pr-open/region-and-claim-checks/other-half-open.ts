/**
 * A row whose Region spans repositories is not closed while another repository's open pull request still names it (agent-org#923).
 */
import { closesReferences, extractClosesDeclaration } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { REPO } from "../../project/project-identity.ts";
import { referencesInReason } from "../reason-references.ts";
import type { OpenPull, RegionRow } from "../region-and-claim-checks.types.ts";
import type { OtherHalfReads, OtherHalfRow, OtherRepositoryRead } from "./other-half-open.types.ts";

/** agent-org#923: a `Refs` line of a pull request body, which names a row without closing it. */
const REFS_LINE = /^\s*Refs\b.*$/gm;

/**
 * agent-org#923: A `Closes` OF A ROW WHOSE REGION SPANS SEVERAL REPOSITORIES IS REFUSED while another repository's open pull request names that row,
 * because that half is still open: a11ign#4969 closed its row with the second half unmerged. Only `create` asks, and the refusal says what to write
 * instead (`Closes: none -- first half of <row>`). A repository whose open pull requests cannot be listed REFUSES too, as an unread row does: an
 * empty answer after a failed read would pass exactly when GitHub is down. Every repository of the Region but this tree's is asked.
 * The key a refusal names is qualified, because a bare `#N` in another repository's pull request reads as that repository's row.
 * @param rows the rows the body closes, each with its Region
 * @param dependencies the pull request's repository and the open-pull reader
 * @param dependencies.prRepo the repository this pull request opens in
 * @param dependencies.openPulls lists a repository's open pull requests, or null when it cannot
 * @returns the refusal, or null when no other half is open
 */
export function otherHalfRefusal(rows: RegionRow[], { prRepo, openPulls }: OtherHalfReads): string | null {
  for (const row of rows) {
    const refusal = otherHalfOfSpanningRow(row, { prRepo, openPulls });
    if (refusal !== null) return refusal;
  }
  return null;
}

function otherHalfOfSpanningRow(row: RegionRow, { prRepo, openPulls }: OtherHalfReads): string | null {
  if (row.repositories.length < 2) return null;
  const key = `${row.reference.repo ?? REPO}#${row.reference.number}`;
  return otherHalfOfRow({ row, key, prRepo, openPulls });
}

function otherHalfOfRow({ row, key, prRepo, openPulls }: OtherHalfRow): string | null {
  const spans = row.repositories.join(" and ");
  for (const repository of row.repositories) {
    const refusal = repository === prRepo ? null : refusalOfOtherRepository({ row, repo: repository, spans, key, openPulls });
    if (refusal !== null) return refusal;
  }
  return null;
}

function refusalOfOtherRepository({ row, repo, spans, key, openPulls }: OtherRepositoryRead): string | null {
  const pulls = openPulls(repo);
  if (pulls === null) {
    return `pr-open: REFUSED -- ${row.name}'s Region spans ${spans}, and the open pull requests of ${repo} could not be read, so whether that half is still open cannot be said. `
      + "Retry once GitHub answers. Nothing was sent to GitHub (agent-org#923).";
  }
  const holder = pulls.find((pull) => isNamingRow(pull, key, repo));
  if (holder === undefined) return null;
  return `pr-open: REFUSED -- ${row.name}'s Region spans ${spans}, and ${repo}#${holder.number} is open and names ${key}, so a \`Closes\` of ${key} here `
    + `would close the row while that half is still open. Write \`Closes: none -- first half of ${key}\` in this pull request instead, and close the row `
    + "from the pull request that finishes its last half. Nothing was sent to GitHub (agent-org#923).";
}

/**
 * agent-org#923: whether an open pull request NAMES the row `rowKey` (`owner/repo#N`): its `Closes` list, a `Closes: none` reason, or a `Refs` line. A
 * bare number is the pull request's own repository's, as GitHub reads it (`pullRepository`), so it names the row only from the row's repository.
 * @param pull the open pull request
 * @param rowKey the row as `owner/repo#N`
 * @param pullRepository the repository the pull request is open in
 */
function isNamingRow(pull: OpenPull, rowKey: string, pullRepository: string): boolean {
  const declaration = extractClosesDeclaration(pull.body);
  const closed = declaration.kind === "closes" ? closesReferences(declaration) : (declaration.kind === "none" ? referencesInReason(declaration.reason) : []);
  const referenced = pull.body.matchAll(REFS_LINE).flatMap(([line]) => referencesInReason(line)).toArray();
  return [...closed, ...referenced].some((reference) => `${reference.repo ?? pullRepository}#${reference.number}`.toLowerCase() === rowKey.toLowerCase());
}
