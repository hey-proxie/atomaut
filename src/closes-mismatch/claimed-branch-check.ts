/**
 * A THIRD DIRECTION (#4770, chairman 2026-10-10: "tickets should be one deliverable"): `Closes: none` on the PR that IS a claimed row's
 * deliverable. Neither of the two directions of `mismatch-report.ts` sees it -- a `none` that closes nothing agrees with what GitHub resolved -- and it is the loophole
 * that kept five of 29 rows open after their own PR merged (#4148, #4741, #4451, #4449, #4203 of the tracker). The fact compared is DATA: the PR's
 * head ref against the `Claimed-branch:` of every open claimed row's claim record, never the row's number against the PR's. A PR on no
 * row's branch (a dependency bump, a docs-only change) is unaffected. See `claimedBranchReport`.
 *
 * IN ANY TRACKER (agent-org#744, chairman 2026-10-10: "why are there so many workers hanging about in herdr?" -- fifteen panes, none working,
 * each holding a row whose pull request had merged as `Closes: none`). The rows were read from `REPO`'s tracker alone, so a claimed row of
 * another declared tracker (the machinery rows of `a11ign/agent-org`) was never matched. The rows are now those of EVERY declared tracker, and
 * a tracker that cannot be read is "could not tell" for the absence of a match and never "no claim"; a match in a readable one still refuses.
 * `pr-open.ts` asks the same question before it sends, so the author is told at the command and not after the merge.
 */

import type { ClosesDeclaration } from "../acceptance-commands/command-classes-and-declarations.ts";
import { claimRecordOf } from "../claims/claim-record.ts";
import type { CannotRuleOutInput, ClaimedBranchOptions, ClaimedBranchPr, ClaimedBranchReport, HeadClaimInput, HolderRefusalInput, VerdictResult } from "../closes-mismatch-check.types.ts";
import { REPO } from "../project/project-identity.ts";
import { lookupClaimedRowsOfTrackers, lookupPrHead, trackerReposFor } from "./claimed-branch-reads.ts";
import type { ClaimedBranchReads, ClaimedRow, PrHead } from "./claimed-branch-reads.types.ts";

/**
 * The third direction end to end: asks only when the declaration is `none` (every well-formed PR with a `Closes` costs nothing extra).
 * @param declaration the Closes declaration the body wrote
 * @param pr the pull request
 * @param pr.prNumber the pull request's number
 * @param pr.prRepo the repository the pull request is in
 * @param reads the two reads of the head and of the open claimed rows, injectable so the wiring is testable without GitHub
 */
export function claimedBranchStep(declaration: ClosesDeclaration, pr: ClaimedBranchPr, reads: ClaimedBranchReads = liveClaimedBranchReads): VerdictResult | null {
  if (declaration.kind !== "none") return null;
  return claimedBranchVerdict(claimedBranchReport(declaration, reads.head(pr.prNumber, pr.prRepo), { rows: reads.rows(pr.prRepo), prRepo: pr.prRepo }));
}

/**
 * Pure. What the third direction prints and exits with. Only a refusal exits 1: a skip prints its reason and exits 0 so the check's two other
 * directions still run after it; `null` when the declaration is not `none` and this direction has nothing to say.
 * @param report the third direction's report
 */
export function claimedBranchVerdict(report: ClaimedBranchReport): VerdictResult | null {
  if (report.ok === null) return { exit: 0, lines: [`CLOSES MISMATCH: skipped the claimed-branch comparison -- ${report.reason}`] };
  if (report.ok) return report.note === null ? null : { exit: 0, lines: [`CLOSES MISMATCH: claimed branch ok -- ${report.note}`] };
  return { exit: 1, lines: ["CLOSES MISMATCH: REFUSED -- a claimed row's own pull request cannot keep the row open:", ...report.reasons.map((reason) => `  ${reason}`)] };
}

/** The live reads of the claimed-branch direction: the PR's head, and the open claimed rows of every declared tracker. */
const liveClaimedBranchReads: ClaimedBranchReads = { head: lookupPrHead, rows: (prRepository) => lookupClaimedRowsOfTrackers(trackerReposFor(prRepository)) };

/**
 * Pure. Does a PR declaring `Closes: none` sit on the claimed branch of an open row? The comparison is the head ref against each row's
 * `Claimed-branch:` -- by REF, so a PR number that happens to equal a row number is no match and a row's branch under another number is
 * one. `claimRecordOf` is the claim-stall reader: a RELEASED claim has no branch, so a released row does not hold its old branch.
 *
 * `ok: null` is "could not say" and is never "no row holds it": a failed read of the head or of the rows, a TRACKER whose rows were not read, and a
 * row whose claim record lies beyond the comments read, are each named (this repo's own rule throughout `merge-guard/lookups.ts`). A row that
 * does name the branch still refuses when another tracker could not be read: only the absence of a match is unprovable.
 *
 * A row is named in full (`owner/repo#n`) unless both it and the PR are the default tracker's: a bare `Closes #n` in a pull request of any
 * other repository names THAT repository's issue (#2995), which is not what the refusal asks the author to write.
 * @param declaration the Closes declaration the body wrote
 * @param head the pull request's head branch and whether it is a fork's, or `null` when it could not be read
 * @param options the open claimed rows, and the repository the pull request is in
 * @param options.rows the open claimed rows, with the trackers that could not be read named, or `null` when they could not be read
 * @param options.prRepo the repository the pull request is in, which a bare `Closes #n` names
 */
export function claimedBranchReport(declaration: ClosesDeclaration, head: PrHead | null, options: ClaimedBranchOptions): ClaimedBranchReport {
  const { rows, prRepo: prRepository = REPO } = options;
  if (declaration.kind !== "none") return { ok: true, note: null };
  if (head === null) return { ok: null, reason: "could not read the PR's head branch, so cannot say whether it is a claimed row's" };
  if (rows === null) return { ok: null, reason: "could not read the open claimed rows' claim records" };
  if (head.fork) return { ok: true, note: `${head.branch} comes from a fork, which no claim names` };
  return headClaimVerdict({ rows, head, prRepo: prRepository });
}

function headClaimVerdict({ rows, head, prRepo }: HeadClaimInput): ClaimedBranchReport {
  const { rows: list, unreadTrackers } = Array.isArray(rows) ? { rows, unreadTrackers: [] as string[] } : rows;
  const holders = list.filter((row) => claimRecordOf(row.comments)?.branch === head.branch);
  if (holders.length > 0) return holderRefusal({ holders, branch: head.branch, prRepo });
  const cannot = cannotRuleOutReasons({ list, unreadTrackers, branch: head.branch, prRepo });
  if (cannot.length > 0) return { ok: null, reason: cannot.join("; ") };
  return { ok: true, note: `${head.branch} is no open row's claimed branch` };
}

function holderRefusal({ holders, branch, prRepo }: HolderRefusalInput): ClaimedBranchReport {
  const named = holders.map((row) => rowNameIn(row, prRepo));
  return { ok: false, reasons: [
    `you declared a \`none\` Closes line, but this PR's branch ${branch} is the claimed branch of open row ${named.join(", ")}: the PR that IS a row's `
      + "deliverable closes that row (one deliverable per row).",
    `declare \`Closes ${named[0]}\`, and file what remains (a live reading, a decision, a later step) as its own row; the merge then closes the row and files the verify row.`,
  ] };
}

function cannotRuleOutReasons({ list, unreadTrackers, branch, prRepo }: CannotRuleOutInput): string[] {
  const unreadable = list.filter((row) => row.unreadable).map((row) => rowNameIn(row, prRepo));
  return [
    ...(unreadable.length > 0 ? [`the claim record of ${unreadable.join(", ")} lies beyond the comments read, so ${branch} cannot be ruled out as its branch`] : []),
    ...(unreadTrackers.length > 0 ? [`could not read the open claimed rows of ${unreadTrackers.join(", ")}, so ${branch} cannot be ruled out as a row's branch there`] : []),
  ];
}

function rowNameIn(row: ClaimedRow, prRepository: string): string {
  return prRepository === REPO && (row.repo ?? REPO) === REPO ? `#${row.number}` : `${row.repo ?? REPO}#${row.number}`;
}
