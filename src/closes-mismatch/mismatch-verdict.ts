/**
 * What a mismatch prints and exits with: refused, or passed with a warning when GitHub resolves no closing reference anywhere in the repository.
 */

import { extractClosesDeclaration } from "../acceptance-commands/acceptance-report-and-closure.ts";
import type { ClosesSibling, RecentClosesPr, RefusalVerdict, RefusedMismatch, UnderTest, VerdictResult } from "../closes-mismatch-check.types.ts";

/** How many recent other open-or-merged PRs declaring a `Closes` must ALL resolve nothing before the fault is called repo-wide. */
export const REPO_WIDE_SIBLINGS = 3;

/**
 * The warning the repo-wide case PASSES with (#2822). It names the condition and the remedy: the post-merge closer
 * closes the declared rows from the body, because GitHub will not.
 */
export const REPO_WIDE_WARNING = Object.freeze([
  "CLOSES MISMATCH: WARNING -- GitHub resolved no closing reference for this PR or for the last "
    + `${REPO_WIDE_SIBLINGS} open PRs that declare one, so the condition is repo-wide and not this body.`,
  "  Passing: the post-merge closer (close-rows-for-merged-pr.ts) will close the declared rows FROM THE BODY'S "
    + "DECLARATION, because GitHub resolved none.",
]);

/**
 * Pure. The newest `REPO_WIDE_SIBLINGS` OTHER open or merged PRs whose body declares a non-empty `Closes` (drafts
 * included), each with the numbers GitHub resolved for it. `recentPrs` is newest first, as the lookup
 * returns it. `null` in, `null` out: a lookup that could not ask has no siblings to name (#2810).
 * @param recentPrs the recent pull requests, newest first, each with its number, body and resolved numbers
 * @param prNumber the PR under test, never its own sibling
 */
export function recentClosesSiblings(recentPrs: RecentClosesPr[] | null, prNumber: number): ClosesSibling[] | null {
  if (recentPrs === null) return null;
  return recentPrs
    .filter((pr) => pr.number !== prNumber)
    .filter((pr) => {
      const declaration = extractClosesDeclaration(pr.body);
      return declaration.kind === "closes" && declaration.numbers.length > 0;
    })
    .slice(0, REPO_WIDE_SIBLINGS)
    .map(({ number, resolved }) => ({ number, resolved }));
}

/**
 * Pure. What a mismatch prints and exits with (#2822). PASSES, with the warning, ONLY when
 * `isRepositoryWideResolutionFault` holds: this PR declares a number, GitHub resolved none for it, and all
 * `REPO_WIDE_SIBLINGS` recent siblings resolved none either. Every other mismatch -- an accidental closure even
 * while the condition is repo-wide, a lone mismatch, too few siblings, an unreadable sibling lookup, a partial
 * resolution -- is `refusal`, byte for byte. Absence of evidence never passes: `siblings: null` is refused.
 * @param report the mismatch report of the comparison
 * @param report.ok always `false` here, since a mismatch is what is judged
 * @param report.reasons the reasons the declared and resolved numbers disagree
 * @param underTest the numbers this PR declared and the ones GitHub resolved for it
 * @param underTest.declared the numbers the PR declared
 * @param underTest.resolved the numbers GitHub resolved for it
 * @param siblings the recent siblings, or `null` when they could not be read
 */
export function mismatchVerdict(report: RefusedMismatch, underTest: UnderTest, siblings: ClosesSibling[] | null): VerdictResult {
  if (isRepositoryWideResolutionFault(underTest, siblings)) return { exit: 0, lines: [...REPO_WIDE_WARNING] };
  return refusal(report);
}

/**
 * Pure. What a REFUSED report prints and exits with. The exit is the literal 1 for every refusal, and the words
 * are today's for every one of them (#2810). The repo-wide case is not refused any more (#2822) -- see
 * `repoWideWarning` -- so `refusal` is never asked about it and cannot turn a refusal into a pass.
 * @param report the mismatch report whose reasons are printed
 * @param report.ok always `false` here, since a mismatch is what is printed
 * @param report.reasons the reasons the declared and resolved numbers disagree
 */
export function refusal(report: RefusedMismatch): RefusalVerdict {
  const head = "CLOSES MISMATCH: REFUSED -- what you declared and what GitHub will actually close disagree:";
  return { exit: 1, lines: [head, ...report.reasons.map((reason) => `  ${reason}`)] };
}

/**
 * Pure. Is GitHub's failure to resolve a closing reference a REPO-WIDE condition rather than this body's
 * fault (#2810)? Only when the PR under test declares at least one number and resolves none, and EVERY
 * one of exactly `REPO_WIDE_SIBLINGS` recent siblings resolves none. `siblings: null` (could not ask) and
 * fewer than three siblings are both "cannot say", which reads as NOT repo-wide: unread data is never
 * evidence of a fault. #2822: it is the ONE condition `mismatchVerdict` passes on (with a warning); it decides nothing else.
 * @param underTest the numbers this PR declared and the ones GitHub resolved for it
 * @param underTest.declared the numbers the PR declared
 * @param underTest.resolved the numbers GitHub resolved for it
 * @param siblings the recent siblings, or `null` when they could not be read
 */
export function isRepositoryWideResolutionFault(underTest: UnderTest, siblings: ClosesSibling[] | null): boolean {
  const isUnresolvedDeclaration = underTest.declared.length > 0 && underTest.resolved.length === 0;
  if (!isUnresolvedDeclaration || siblings === null || siblings.length < REPO_WIDE_SIBLINGS) return false;
  return siblings.every((sibling) => sibling.resolved.length === 0);
}
