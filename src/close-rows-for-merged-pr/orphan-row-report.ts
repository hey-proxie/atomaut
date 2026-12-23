import { attempt } from "../lib/attempt.ts";
import { CLAIM_LABEL } from "../claims/claim-labels.ts";
import { rows } from "../plugins/rows.ts";
import { gh } from "./code-host-call.ts";
import { rowNumberFromBranch } from "./closure-plan.ts";
import { prName } from "./row-names.ts";

/**
 * #2036: the report's one lookup and its one comment, wired. Split from `main` for the same reason
 * `applyClosurePlan` is -- so the WIRING is unit-testable without a live `gh` -- and the effects are
 * injected for the same reason: a defaulted effect is a live GitHub call that a test reaches through the
 * one it omitted (#1400).
 *
 * IT NEVER FAILS THE RUN. The rows this job actually closes are the point; a report that could not be
 * posted must not turn a clean merge into a red job, so every outcome here is a log line and a return.
 * The report is the one place that can say so, since every other check reads this merged pull request as healthy.
 * @param given the merged pull request: its branch, number, merge sha and declaration line
 * @param given.branch the branch the pull request was built from
 * @param given.prNumber the pull request's number
 * @param given.sha the merge's commit sha
 * @param given.declaration the body's `Closes:` line, as written
 * @param effects the lookup and the comment, both injected
 * @param effects.lookupRow reads the row the branch names, `null` when it cannot be read
 * @param effects.comment posts the report on the row
 * @returns the row reported on, or `null` when nothing was said
 */
export function reportOrphanedRow({ branch, prNumber, sha, declaration }: { branch: string | null; prNumber: string; sha: string; declaration: string; }, { lookupRow, comment }: {
        lookupRow: (n: number) => { number: number; state: string; labels: string[]; } | null;
        comment: (n: number, text: string) => void;
    }): number | null {
  const rowNumber = rowNumberFromBranch(branch);
  if (rowNumber === null) return null;
  const report = orphanedRowReport({ row: lookupRow(rowNumber), prNumber, sha, branch: (branch as string), declaration });
  if (report === null) return notReportedRow(branch, rowNumber);
  comment(report.number, report.comment);
  return report.number;
}

function notReportedRow(branch: string | null, rowNumber: number): null {
  console.log(`CLOSE-ROWS: branch \`${branch}\` names #${rowNumber}, which is not an open claimed row `
    + "-- nothing to report (#2036).");
  return null;
}

/**
 * #2036: A MERGED PR THAT CLOSED NO ROW, WHOSE BRANCH NAMES ONE THAT IS STILL OPEN AND STILL CLAIMED.
 *
 * ## Why this exists at all
 *
 * Every component behaves as designed and the row stays open. The declaration is well-formed, so `gate`
 * passes it; GitHub resolves no issue, so `closes-mismatch-check.ts` -- which compares DECLARED against
 * RESOLVED -- sees the two sides AGREE and reads that as healthy; and `applyClosurePlan` correctly closes
 * nothing. Measured 2026-09-22 on #2011 (branch `agent/worktree-prune-unit-2000`), which merged at
 * 22:43:48Z carrying #2000's own body text as its `Closes: none` reason. #2000 sat `in-progress` with its
 * work on `main` until a session came back and closed it by hand fifteen minutes later. NOTHING WOULD
 * HAVE CLOSED IT: no cause fires for a row whose PR has already merged.
 *
 * ## Why a REPORT and not a close, stated before anyone asks
 *
 * `Closes: none` on a row-numbered branch is LEGITIMATE AND COMMON -- a row that takes several PRs
 * declares it on every PR but the last. Scanned over the last 120 merged PRs whose branch ends in a row
 * number: 18 did not close that row, all declaring `Closes: none`, and most of them correctly. So a check
 * that REFUSED this shape would refuse the normal case, which is the failure mode this repo has measured
 * repeatedly. `close-merged-rows.mjs`'s own ruling holds -- "closing needs the sha and a sentence" -- and
 * this says the one thing nothing currently says: this PR was built for you and it has merged.
 *
 * PURE, so the negative half is testable without a live `gh`: THE NEGATIVE HALF IS THE HALF THAT MATTERS.
 *
 * A row the lookup could not read is not a row that needs a report, because "could not ask" and "asked and got nothing" are different states. An open row that is unclaimed is nobody's, so reporting there would speak into an empty room.
 * @param given the report's facts: the row as read, the pull request, its merge sha, branch and declaration line
 * @param given.row the row the branch names, `null` when it could not be read
 * @param given.prNumber the pull request's number
 * @param given.sha the merge's commit sha
 * @param given.branch the branch the pull request was built from
 * @param given.declaration the body's `Closes:` line, as written
 * @returns what to post, or `null` to stay silent
 */
export function orphanedRowReport({ row, prNumber, sha, branch, declaration }: {
        row: { number: number; state: string; labels: string[]; } | null; prNumber: string;
        sha: string; branch: string; declaration: string;
    }): { number: number; comment: string; } | null {
  if (row === null) return null;
  if (row.state !== "OPEN") return null;
  if (!row.labels.includes(CLAIM_LABEL)) return null;
  return { number: row.number, comment: orphanedRowFacts({ prNumber, sha, branch, declaration }) + orphanedRowAdvice(sha) };
}

function orphanedRowFacts({ prNumber, sha, branch, declaration }: { prNumber: string; sha: string; branch: string; declaration: string; }): string {
  return `**PR ${prName(prNumber)} was built for this row and has merged, but it `
    + `closed no row -- so this row is still open and still \`${CLAIM_LABEL}\`.**\n\n`
    + `- PR: ${prName(prNumber)}, merged as \`${sha}\`\n`
    + `- Branch: \`${branch}\`, which names this row\n`
    + `- Its declaration: ${declaration}\n\n`;
}

function orphanedRowAdvice(sha: string): string {
  return "`Closes: none` is legitimate and common -- a row that takes several PRs declares it on every PR "
    + "but the last -- so this is a REPORT, not a refusal and not a close. But nothing else will say it: "
    + "the declaration is well-formed so `gate` passes it, GitHub resolves no issue so the "
    + "declared-vs-resolved check sees both sides agree, and no cause fires for a row whose PR has "
    + "already merged (#2036, measured on #2000/#2011).\n\n"
    + `**If the work has landed, close this row with the sha and a sentence** -- \`git show ${sha}\` is `
    + "what merged. **If it stays open, say why here**, so the next reader does not have to work it out.";
}

/**
 * #2036: THE `Closes:` LINE, FOR QUOTING BACK -- and deliberately NOT `extractClosesDeclaration`.
 *
 * This decides NOTHING. What this PR closed is already GitHub's own answer (`closingIssuesReferences`,
 * read above); this only puts the author's own sentence in front of the person who has to act, so they
 * can see at a glance whether the reason still holds. `closes-mismatch-check.ts`'s `findClosingPhrase`
 * draws exactly this line for exactly this reason -- "used only to LOCATE the phrase in the body for a
 * refusal message, never to decide the verdict" -- and a parser that decides nothing is not a second copy
 * of one that does.
 *
 * The real parser is also a heavier import than this path should carry: `acceptance-commands.ts` pulls
 * `region-paths.ts`, `local-import-closure.ts` and `cli-flags.ts` behind it, and this job runs with
 * `actions/checkout` and nothing else (see this file's own header on why that matters).
 *
 * @param body @returns {string} the declaration as written, or a stated absence -- never a guess
 */
export function declarationLine(body: string): string {
  const line = (body ?? "").split(/\r?\n/).map((bodyLine) => bodyLine.trim()).find((bodyLine) => /^closes:/i.test(bodyLine));
  return line ? `\`${line}\`` : "_(no `Closes:` line found in the PR body)_";
}

/**
 * #2036: THE LIVE EFFECTS OF THE ORPHANED-ROW REPORT, named here for the reason `liveClosureEffects`
 * gives. `lookupRow` reads `null` for a row that could not be read AT ALL -- a number the branch happened
 * to end in that is no issue here, a lookup that failed -- which `orphanedRowReport` then stays silent
 * about, because "could not ask" is never "nothing to say".
 * @param repo the repository the row is in
 * @returns the lookup and the comment, both bound to the repository
 */
export function liveOrphanEffects(repo: string): {
    lookupRow: (n: number) => { number: number; state: string; labels: string[]; } | null;
    comment: (n: number, text: string) => void;
} {
  return {
    lookupRow: (rowNumber) => lookupRowOrSay(repo, rowNumber),
    comment: (rowNumber, text) => commentOrSay(repo, rowNumber, text),
  };
}

function lookupRowOrSay(repo: string, rowNumber: number): { number: number; state: string; labels: string[]; } | null {
  try {
    return rows().rowNumberStateAndLabelsOf({ repo, number: rowNumber, run: gh });
  } catch (cause) {
    console.log(`CLOSE-ROWS: could not read #${rowNumber} to report on it -- ${cause instanceof Error ? cause.message : cause}`);
    return null;
  }
}

function commentOrSay(repo: string, rowNumber: number, text: string): void {
  const reported = attempt(() => {
    rows().commentOnIssue({ repo, issue: rowNumber, body: text, run: gh });
    console.log(`CLOSE-ROWS: #${rowNumber} REPORTED -- its PR merged closing no row (#2036).`);
  });
  if (!reported.ok) console.log(`CLOSE-ROWS: #${rowNumber} could not be reported on -- ${reported.error instanceof Error ? reported.error.message : reported.error}`);
}
