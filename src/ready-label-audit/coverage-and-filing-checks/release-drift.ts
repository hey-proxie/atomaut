/**
 * The check that the out-of-release label and the out-of-release milestone name the same rows.
 */
import { OUT_OF_RELEASE_LABEL } from "../../board/board-data.ts";
import { OUT_OF_RELEASE_MILESTONE } from "../../project/project-vocabulary.ts";
import { readLabelledRows } from "../tracker-walk/labelled-row-reads.ts";
import { issuePages, listUntilShort } from "../tracker-walk/page-walk.ts";
import type { DriftRows, NumberedRow, ReleaseDriftRead } from "./release-drift.types.ts";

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
