/**
 * The check that compares criterion-coverage.ts with the tracker: no criterion reads `reachable` while its row is closed completed.
 * The release-label and filing-rule checks are in `coverage-and-filing-checks/`.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { CoverageDisagreement } from "./coverage-and-filing-checks.types.ts";
import type { ClosedIssue } from "./index.types.ts";
import { fetchClosedCompletedIssues } from "./tracker-walk.ts";

const CRITERION_COVERAGE_PATH =
  fileURLToPath(new URL("../../../judge/src/criterion-coverage.ts", import.meta.url));

/**
 * A floor sized below today's count, so a new `reachable` criterion does not fail the check. The failure it guards against is the scan matching nothing, which would report an empty disagreement list as clean.
 */
const MIN_CRITERIA_EXAMINED = 50;

/**
 * Reports criteria that `criterion-coverage.ts` reads as `reachable` while their closed row is completed.
 * The criterion table is read as text, never imported: this file runs under plain `node`, and the package publishes no subpath for it.
 */
export function reportCoverageTrackerDisagreement() {
  const statuses = readCriterionStatuses();
  const closedIssues = fetchClosedCompletedIssues();
  const disagreements = coverageTrackerDisagreements(statuses, closedIssues);
  reportNoRowCriteria(reachableCriteriaWithoutRow(statuses, closedIssues));
  if (disagreements.length === 0) {
    reportCoverageAgreement(statuses.size);
    return 0;
  }
  reportCoverageDisagreements(disagreements);
  return disagreements.length;
}

/**
 * The status of each criterion in `criterion-coverage.ts`, refused when too few were found to trust the scan.
 */
function readCriterionStatuses(): Map<string, string> {
  const source = readFileSync(CRITERION_COVERAGE_PATH, "utf8");
  const statuses = criterionStatusesFromSource(source);
  if (statuses.size < MIN_CRITERIA_EXAMINED) {
    throw new Error(`ready-label-audit: only ${statuses.size} criteria found in ${CRITERION_COVERAGE_PATH} `
      + `-- refusing to report a clean disagreement list having barely read the file. Expected at least `
      + `${MIN_CRITERIA_EXAMINED}.`);
  }
  return statuses;
}

/**
 * The stdout line that names the `reachable` criteria with no row to examine, when there are any.
 * @param noRow the criteria that have no owning closed row
 */
function reportNoRowCriteria(noRow: string[]): void {
  if (noRow.length > 0) {
    process.stdout.write(`NO ROW FOUND  ${noRow.join(", ")} read \`reachable\` and no closed-COMPLETED `
      + `row's title starts with the criterion number -- not evidence either way, just unexamined.\n`);
  }
}

/**
 * The `OK` line for a read in which no criterion disagrees with its row.
 * @param examined how many criteria were examined
 */
function reportCoverageAgreement(examined: number): void {
  process.stdout.write(`OK  ${examined} criteria in criterion-coverage.ts examined, none reads `
    + `\`reachable\` while its own tracker row is closed COMPLETED\n`);
}

/**
 * One `DISAGREEMENT` line per disagreeing pair, then the count on stderr.
 * @param disagreements the criterion and row pairs that disagree
 */
function reportCoverageDisagreements(disagreements: CoverageDisagreement[]): void {
  for (const { criterion, status, row } of disagreements) {
    process.stdout.write(`DISAGREEMENT  ${criterion} reads \`${status}\` in criterion-coverage.ts and `
      + `#${row.number} "${row.title}" is closed COMPLETED -- the two artefacts cannot both be right.\n`);
  }
  process.stderr.write(`\n${disagreements.length} criterion/row pair(s) disagree about whether the rule `
    + `exists -- criterion-coverage.ts is the artefact the rule's own code has to agree with, so it is `
    + `the one to trust; the row's closure is the one to fix.\n`);
}

/**
 * Pure: every `reachable` criterion for which no closed row matches the title convention.
 * This is a third state, apart from agreeing and disagreeing: the check could not look such a criterion up, so the reader must be told rather than shown a clean result.
 * @param statuses the status of each criterion, by number
 * @param closedIssues the closed issues to match titles against
 */
function reachableCriteriaWithoutRow(statuses: Map<string, string>, closedIssues: ClosedIssue[]): string[] {
  const without = [];
  for (const [criterion, status] of statuses) {
    if (status !== "reachable") continue;
    if (!criterionOwningRow(criterion, closedIssues)) without.push(criterion);
  }
  return without;
}

/**
 * The closed issue that is this criterion's own tracker row, by the convention that a row's title begins with the criterion number. That is a convention and not a GitHub field.
 * It returns `undefined` when no title matches, so "no row found" never reads as "found and it agrees".
 * @param criterion the criterion number, such as `1.2.3`
 * @param closedIssues the closed issues to match titles against
 */
function criterionOwningRow(criterion: string, closedIssues: ClosedIssue[]): ClosedIssue | undefined {
  const prefix = new RegExp(String.raw`^${criterion.replaceAll(".", String.raw`\.`)}(?:\s|$)`);
  return closedIssues.find((i) => prefix.test(i.title));
}

/**
 * Pure: every `reachable` criterion whose owning row is closed `COMPLETED`.
 * Only `reachable` means no code exists at all, so only it disagrees with a completed row; `partial` is the file's own answer for work that is partly done.
 * The examined-count floor is asserted by the caller, `reportCoverageTrackerDisagreement`, so this function stays pure.
 * @param statuses the status of each criterion, by number
 * @param closedIssues the closed issues to match titles against
 */
function coverageTrackerDisagreements(statuses: Map<string, string>, closedIssues: ClosedIssue[]): CoverageDisagreement[] {
  const disagreements: CoverageDisagreement[] = [];
  for (const [criterion, status] of statuses) {
    const row = disagreeingRowOf(criterion, status, closedIssues);
    if (row !== undefined) disagreements.push({ criterion, status, row });
  }
  return disagreements;
}

/**
 * The completed row that contradicts one criterion's status, or `undefined` when there is none.
 * @param criterion the criterion number
 * @param status the criterion's status in `criterion-coverage.ts`
 * @param closedIssues the closed issues to match titles against
 */
function disagreeingRowOf(criterion: string, status: string, closedIssues: ClosedIssue[]): ClosedIssue | undefined {
  if (status !== "reachable") return undefined;
  const row = criterionOwningRow(criterion, closedIssues);
  if (!row || row.stateReason !== "COMPLETED") return undefined;
  return row;
}

/**
 * Pure: every `"N.N.N": { ... status: "word"` pair the criterion table declares, in source order.
 * Comments before `status:` are skipped, since several entries explain the status before the field, so this reads what the object literal assigns, not the first quoted word after the key.
 * @param source the text of `criterion-coverage.ts`
 */
function criterionStatusesFromSource(source: string): Map<string, string> {
  const map: Map<string, string> = new Map();
  const pattern = /"(\d+\.\d+\.\d+)":\s*\{\s*(?:\/\/[^\n]*\n\s*)*status:\s*"(\w[\w-]*)"/g;
  for (const match of source.matchAll(pattern)) {
    map.set(match[1], match[2]);
  }
  return map;
}
