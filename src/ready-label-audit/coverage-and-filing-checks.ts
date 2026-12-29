/**
 * The checks that compare criterion-coverage.ts with the tracker, the out-of-release label with its milestone, and the two copies of the filing rule.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { OUT_OF_RELEASE_LABEL } from "../board/board-data.ts";
import { rows as hostRows } from "../plugins/rows.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";
import { OUT_OF_RELEASE_MILESTONE } from "../project/project-vocabulary.ts";
import type { CoverageDisagreement, DriftRows, GuidanceDrift, NumberedRow, ReleaseDriftRead } from "./coverage-and-filing-checks.types.ts";
import type { ClosedIssue } from "./index.types.ts";
import { fetchClosedCompletedIssues } from "./tracker-walk.ts";
import { trackerRepository } from "./tracker-walk/audit-scope.ts";
import { readLabelledRows } from "./tracker-walk/labelled-row-reads.ts";
import { ghRun, issuePages, listUntilShort } from "./tracker-walk/page-walk.ts";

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

/**
 * Reports rows that declare themselves out of release by one of the label and the milestone and not the other.
 * The milestone side is read through the walk, since a hand-set cap goes stale silently once the population passes it. The label side is a connection read.
 */
export function reportReleaseDrift() {
  const { labelledCount, milestonedCount, labelOnly, milestoneOnly } = readReleaseDrift();
  if (labelOnly.length === 0 && milestoneOnly.length === 0) {
    reportReleaseAgreement(labelledCount, milestonedCount);
    return 0;
  }
  reportReleaseDriftRows(labelOnly, milestoneOnly);
  return 1;
}

/**
 * Reads the rows that carry the out-of-release label and the rows in the out-of-release milestone, and compares them.
 */
function readReleaseDrift(): ReleaseDriftRead {
  const labelled: NumberedRow[] = readLabelledRows({ what: "out-of-release rows", label: OUT_OF_RELEASE_LABEL, select: "number" });
  const milestoned = rowsInMilestone(OUT_OF_RELEASE_MILESTONE);
  const { labelOnly, milestoneOnly } = releaseDeclarationDrift(labelled, milestoned);
  return { labelledCount: labelled.length, milestonedCount: milestoned.length, labelOnly, milestoneOnly };
}

/**
 * The open rows in the milestone named, read through the walk, since a hand-set cap goes stale silently once the population passes it.
 * @param milestone the milestone's title
 */
const rowsInMilestone = (milestone: string): NumberedRow[] =>
  listUntilShort({ what: `out-of-release rows`, list: issuePages({ state: "open", fields: ["number"], milestone }) }) as NumberedRow[];

/**
 * The `OK` line for a read in which the label and the milestone name the same rows.
 * @param labelled how many rows carry the label
 * @param milestoned how many rows are in the milestone
 */
function reportReleaseAgreement(labelled: number, milestoned: number): void {
  process.stdout.write(`OK  ${labelled} row(s) carry \`${OUT_OF_RELEASE_LABEL}\` and `
    + `${milestoned} are in "${OUT_OF_RELEASE_MILESTONE}" -- the same set\n`);
}

/**
 * The drift lines for both kinds of disagreement, then the count on stderr.
 * @param labelOnly the rows that carry the label and are not in the milestone
 * @param milestoneOnly the rows in the milestone that do not carry the label
 */
function reportReleaseDriftRows(labelOnly: number[], milestoneOnly: number[]): void {
  reportLabelOnlyRows(labelOnly);
  reportMilestoneOnlyRows(milestoneOnly);
  process.stderr.write(`\n${labelOnly.length + milestoneOnly.length} row(s) declare themselves out of `
    + `release by one of two fields and not the other. Two expressions of one state with nothing `
    + `comparing them is what let \`ready\` and Ready-Status drift across 16 rows unseen.\n`);
}

function reportLabelOnlyRows(rowNumbers: number[]): void {
  for (const rowNumber of rowNumbers) {
    process.stdout.write(`RELEASE DRIFT  #${rowNumber} carries \`${OUT_OF_RELEASE_LABEL}\` and is NOT in the `
      + `"${OUT_OF_RELEASE_MILESTONE}" milestone -- invisible to every milestone view, which is the `
      + `state that milestone was created to end\n`);
  }
}

function reportMilestoneOnlyRows(rowNumbers: number[]): void {
  for (const rowNumber of rowNumbers) {
    process.stdout.write(`RELEASE DRIFT  #${rowNumber} is in "${OUT_OF_RELEASE_MILESTONE}" and does NOT `
      + `carry \`${OUT_OF_RELEASE_LABEL}\` -- invisible to \`board-data.ts\`'s \`outOfRelease()\`, which `
      + `reads the label, so the board's out-of-release figure undercounts it\n`);
  }
}

/**
 * The label `out-of-release` and the milestone `Out of release` both mean outside every release, and a hand edit can make them disagree.
 * This runs in the nightly audit, not in a test: a test asserting a tracker state would fail an unrelated pull request whenever a row was hand-edited, while this audit already holds the token and reports rather than refuses, which is what drift between two hand-editable fields needs.
 * It is pure, with the two sets passed in, so a test can drive it without reaching GitHub.
 * @param labelled open rows carrying the label
 * @param milestoned open rows in the milestone
 */
function releaseDeclarationDrift(labelled: NumberedRow[], milestoned: NumberedRow[]): DriftRows {
  const inMilestone = new Set(milestoned.map((row) => row.number));
  const labelledNumbers = new Set(labelled.map((row) => row.number));
  return {
    labelOnly: labelled.map((r) => r.number).filter((n) => !inMilestone.has(n)).toSorted((a, b) => a - b),
    milestoneOnly: milestoned.map((r) => r.number).filter((n) => !labelledNumbers.has(n)).toSorted((a, b) => a - b),
  };
}

/**
 * The claims both copies of the out-of-release rule must state, each matched by its load-bearing part.
 * `docs/row-filing.md` and the milestone description carry one rule, and two copies with nothing comparing them is the defect this check exists for.
 * Each claim is matched by its load-bearing part, never as a frozen sentence, because the copies differ in punctuation and quotes, and a whole-sentence match would fail on a comma.
 */
const GUIDANCE_CLAIMS: [string, RegExp][] = [
  ["one question", /answers one question/i],
  ["the question itself", /does this block the 20 september publish/i],
  ["not unimportant", /does not mean unimportant/i],
  ["the spelling", /out of release, ready/i],
  ["where importance is said", /importance is said by the ready order/i],
];

const ROW_FILING_DOC = "docs/row-filing.md";

/** Reads both copies, compares them through `guidanceDrift`, and prints what drifted. */
export function reportGuidanceDrift() {
  const document = readRowFilingDocument();
  const drift = guidanceDrift(document, milestoneDescriptionOrNull());
  if (!drift.readable) {
    reportUnreadableMilestone();
    return 1;
  }
  reportGuidanceGone(drift);
  return drift.missingFromDoc.length + drift.missingFromMilestone.length;
}

/**
 * The milestone's description, or null when it cannot be read: a missing scope or a renamed milestone is a fault the caller reports as unknown.
 */
function milestoneDescriptionOrNull(): string | null {
  try {
    return hostRows().milestoneDescriptionOf({ repo: trackerRepository(), title: OUT_OF_RELEASE_MILESTONE, run: ghRun() });
  } catch (error) {
    void error;
    return null;
  }
}

/** Says that the milestone description could not be read, so its agreement with the doc is unknown. */
function reportUnreadableMilestone(): void {
  process.stdout.write(`  the \`${OUT_OF_RELEASE_MILESTONE}\` milestone description could not be read, so whether it `
    + `still carries ${ROW_FILING_DOC}'s rule is UNKNOWN -- not the same as agreeing with it\n`);
}

/**
 * One line per claim that a copy of the rule no longer states.
 * @param drift the claims each copy is missing
 */
function reportGuidanceGone(drift: GuidanceDrift): void {
  for (const [where, gone] of [[ROW_FILING_DOC, drift.missingFromDoc],
    [`the \`${OUT_OF_RELEASE_MILESTONE}\` milestone description`, drift.missingFromMilestone]]) {
    for (const claim of gone) {
      process.stdout.write(`  ${where} no longer states "${claim}" -- the other copy still does, so one of `
        + `them has drifted and ${ROW_FILING_DOC} is the one a filer reads\n`);
    }
  }
}

/**
 * The project's filing guidance, read from the project's checkout, which is the home directory of this repository.
 * Counting directories up from `src` broke when a package split moved this file, so the path is anchored to the home checkout instead.
 */
export function readRowFilingDocument() {
  return readFileSync(join(HOME_CHECKOUT, ROW_FILING_DOC), "utf8");
}

/**
 * Collapses every run of whitespace to one space, so a claim wrapped across lines still matches.
 * @param text the text to collapse
 */
const flattenWhitespace = (text: string): string => text.replaceAll(/\s+/g, " ");

/**
 * Which claims each copy of the rule is missing. This is a deletion detector, not a drift detector: a rule deleted from one copy is caught, but a rule reworded is reported as deleted, and a rule inverted is not caught at all.
 * Only comparing meaning would fix both, and that is not available, so the name is the fix. A false red is a real cost, since it reddens the nightly audit until the copies are re-synced; the remedy is to re-sync the copies, never to loosen a pattern.
 * The spelling claim is the least fragile, because both copies quote it and the pattern matches inside the quotes. A red on it means somebody edited the literal a filer is meant to type, so it is acted on first.
 * A null description is unknown, reported as unreadable rather than as drift, because a missing scope or a renamed milestone is a different fault with a different fix.
 * Whitespace is collapsed before matching, because Markdown wraps lines and the milestone description does not. An empty description counts as absent, so it reads as unreadable, not as dropping every claim.
 * @param document `docs/row-filing.md`'s text
 * @param description the `Out of release` milestone's description
 */
function guidanceDrift(document: string, description: string | null): GuidanceDrift {
  const missing = (text: string) =>
    GUIDANCE_CLAIMS.filter(([, pattern]) => !pattern.test(flattenWhitespace(text))).map(([name]) => String(name));
  const isPresent = typeof description === "string" && description.trim() !== "";
  return {
    readable: isPresent,
    missingFromDoc: missing(document),
    missingFromMilestone: isPresent ? missing(String(description)) : [],
  };
}
