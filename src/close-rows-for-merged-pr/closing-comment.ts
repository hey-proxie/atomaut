import { ANSWER_PREFIX } from "../holds/waiting-condition.ts";
import type { ClosureBasis } from "./closure-plan.ts";
import { prName, rowName } from "./row-names.ts";

/**
 * The whole closing comment, PURE so a test reads the words a row will carry. The `github` basis is the comment
 * this job has always posted, byte for byte.
 * It names the pull request and the merge sha, so a reader can ask `git` what actually landed.
 * @param rowNumber the row the comment is for
 * @param given the pull request, its merge sha, the sessions owing an answer, and the basis
 * @param given.prNumber the pull request's number
 * @param given.sha the merge's commit sha
 * @param given.owedBy the sessions still owing an answer on this row
 * @param given.basis whose word the closure is made on
 * @returns the whole closing comment
 */
export function closingComment(rowNumber: number, { prNumber, sha, owedBy = [], basis = "github" }: { prNumber: string; sha: string; owedBy?: string[]; basis?: ClosureBasis; }): string {
  return `${openingSentence({ rowNumber, prNumber, sha, basis })}If the work did not land, reopen and say so on `
    + `the row: \`git show ${sha}\` is what actually merged.${owedNote(owedBy)}`;
}

/**
 * #2202: THE PARAGRAPH A CLOSING COMMENT ADDS WHEN THE ROW STILL OWES AN ANSWER, or nothing. It says the label
 * was KEPT and why, because a reader of a closed row wearing a live `answer:` label would otherwise take it
 * for the debris `audit` exists to clear -- and clear it, which is the defect this note exists to end.
 * @param owedBy @returns {string}
 */
export function owedNote(owedBy: string[]): string {
  if (owedBy.length === 0) return "";
  const labels = owedBy.map((session) => `\`${ANSWER_PREFIX}${session}\``).join(", ");
  return `\n\n**This row closed with an answer still owed: ${labels} was left ON, deliberately.** Closing `
    + "does not answer the question, and the gate keeps waking the named session for a closed row that still "
    + `wears the label. **Answer on this row, then remove ${labels}** -- that is the only thing that stops it `
    + "(#2202).";
}

/**
 * #2822: THE SENTENCE A CLOSING COMMENT OPENS WITH. A closure made from the body's declaration says so, and
 * says why, because a reader of the row would otherwise take GitHub's silence for a closure GitHub made.
 * @param given the row, the pull request, its merge sha and whose word the closure is made on
 * @param given.rowNumber the row's number
 * @param given.prNumber the pull request's number, as given
 * @param given.sha the merge's commit sha
 * @param given.basis whose word the closure is made on
 * @returns the sentence the closing comment opens with
 */
function openingSentence({ rowNumber, prNumber, sha, basis }: { rowNumber: number; prNumber: string; sha: string; basis: ClosureBasis; }): string {
  if (basis === "closes-none") return closesNoneSentence({ rowNumber, prNumber, sha });
  if (basis === "body") return bodyDeclaredSentence({ rowNumber, prNumber, sha });
  return githubSentence({ rowNumber, prNumber, sha });
}

function closesNoneSentence({ rowNumber, prNumber, sha }: { rowNumber: number; prNumber: string; sha: string; }): string {
  return `Closed by the pipeline: PR ${prName(prNumber)} merged as \`${sha}\` and declared \`Closes: none\` with a reason that names this row (${rowName(rowNumber, prNumber)}) as `
    + "the pull request's own, so the merge is the row's deliverable and the row closes with it (agent-org#750; the chairman, a11ign#4437: a row closes when its "
    + "deliverable merges). What the reason says is still to do is filed as this row's verify row by the same pass.\n\n";
}

function bodyDeclaredSentence({ rowNumber, prNumber, sha }: { rowNumber: number; prNumber: string; sha: string; }): string {
  return `Closed by the pipeline FROM THE PR BODY'S DECLARATION: PR ${prName(prNumber)} merged as \`${sha}\` and `
    + `declared \`Closes ${rowName(rowNumber, prNumber)}\`, but GitHub resolved NO closing reference for it (a repo-wide condition from `
    + `2026-09-30, #2822), so this closure is that declaration read directly from the body rather than GitHub's `
    + "answer.\n\n";
}

function githubSentence({ rowNumber, prNumber, sha }: { rowNumber: number; prNumber: string; sha: string; }): string {
  return `Closed by the pipeline: PR ${prName(prNumber)} merged as \`${sha}\` and declared \`Closes ${rowName(rowNumber, prNumber)}\`.\n\n`
    + `GitHub does not apply a closing reference when the merge is performed by `
    + `\`github-actions[bot]\` -- measured on #310, #321 and #344 (see #298), where three of three bot `
    + `merges left their rows open while two of two human merges closed theirs. This comment and this `
    + `closure are that step, performed explicitly.\n\n`;
}
