// @ts-check
import type { ReviewDiff } from "../../../src/plugins/manifest.ts";

/** The most changed paths the prompt lists (A11-375): above it, the prompt gives their count and the command that lists exactly them. */
export const REVIEW_DIFF_LIST_LIMIT = 300;

/**
 * The words of `diff`, the pull request's own diff, or nothing when no diff was given.
 * @param diff the pull request's own diff, when one was given
 */
export const diffWordsOf = (diff: ReviewDiff | undefined): string[] => (diff === undefined ? [] : [reviewDiffWords(diff)]);

/**
 * THE PULL REQUEST'S OWN DIFF, as the first review, the reprompt and the re-review all state it (A11-375): the command that shows it (`head` against `mergeBase`), the `base` it was worked out against as the code host
 * has it now (`baseTip`), its changed `files` (or, above {@link REVIEW_DIFF_LIST_LIMIT}, their count and the command that lists them), and the rule that a Region finding names only those. The reviewer worked the files
 * out itself with `git diff origin/main...HEAD`, and its sandbox cannot fetch, so against a stale `origin/main` it blocked agent-org#1970 and a11ign#5755 on files `main` had brought in. PURE.
 * @param diff the pull request's own diff
 * @param diff.base the branch the pull request merges into
 * @param diff.baseTip the base's tip as the code host has it now
 * @param diff.mergeBase the merge base of the head and the base
 * @param diff.head the head commit reviewed
 * @param diff.files the changed paths
 */
export function reviewDiffWords({ base, baseTip, mergeBase, head, files }: ReviewDiff): string {
  const listed = files.length <= REVIEW_DIFF_LIST_LIMIT
    ? `It changes exactly ${files.length === 1 ? "this file" : `these ${files.length} files`}:\n\n${files.map((path) => `- ${path}`).join("\n")}`
    : `It changes exactly ${files.length} files, too many to list here: \`git diff --name-only --no-renames ${mergeBase} ${head}\` lists them.`;
  return `This pull request's own diff is \`git diff ${mergeBase} ${head}\`: the merge base of \`${head.slice(0, 8)}\` with \`${base}\` as the code host has it now (\`${baseTip.slice(0, 8)}\`), fetched for you. `
    + `${listed}\n\n${reviewDiffRule(base)}`;
}

/**
 * Which paths a planned ticket's Region holds, as `ticket:paperwork` reads it: those of every step. The row-review skill says it in the same words.
 * On announcement-emulator#312 the reviewer read step 1's list alone and sent the pull request back for a file step 2 names, which the check had let through.
 */
export const WHOLE_TICKET_REGION = "A planned ticket's Region is that of the whole ticket: a path that any step of the plan names is inside it, also when this pull request is another step's, and which step names a path is never a finding.";

/**
 * What the reviewer is told about the changed files it is given (A11-375), with `base`, the branch the pull request merges into.
 * @param base the branch the pull request merges into
 */
export const reviewDiffRule = (base: string): string => "Judge the Region check, `Outside-Region:` lines and any \"touches no other path\" claim against this list only. "
  + "A path that is not on it is not this pull request's: never name it in a Region or Outside-Region finding. "
  + `Do not use this checkout's \`origin/${base}\`, a two-dot diff or the working tree to find the changed files. ${WHOLE_TICKET_REGION}`;
