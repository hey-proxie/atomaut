// @ts-check
import type { MergedStep, StepBase } from "../../board-view/steps/plan-steps.types.ts";
import type { StackedStepBrief, StepRule } from "./stacked-step-text.types.ts";

/** How a stacked run brings in what merged below it before it opens its pull request: said alike of a blocker and of a plan step. */
export const BRING_IN_MERGED_WORK = "bring in its final head (`git fetch origin pull/<n>/head`, then `git merge FETCH_HEAD`), then `git fetch origin` and merge `origin/<the repository's default branch>`.";

/** The words that open each rule on a stack that is already open, where `step` is the number of the step below. */
const onlyOpenStack = (step: number): string => `Only if your pull request was already open while step ${step}'s was still open`;

/** The second rule of a stacked step: no pull request until the one of the step below, the `base` of the brief, has merged, how the run waits for that, and what it brings in then. */
const waitForMergeRule: StepRule = ({ base }) => `Open no pull request while step ${base.step}'s pull request ${base.url} is open: your diff would carry that unreviewed work, and an approval of yours would merge it. This changes when you take the pull request step below. Never push to step ${base.step}'s pull request or its branch. Its review and its checks are not yours to answer either: if the board tells you of one, keep waiting.
   - When your work is ready, push your branch (\`git push -u origin HEAD\`) and end the round with a \`working\` outcome, \`"waitingOn": [{ "pullRequest": "${base.url}", "until": "merged" }]\`, and an \`until\` time.
   - Once it has merged, ${BRING_IN_MERGED_WORK} Re-run the checks, then take the pull request step below as written, with no \`--base\` (HEY-184).
   - If it was closed without merging, look for the replacement pull request of step ${base.step}, and wait for that one the same way. If there is none, end with a \`working\` outcome whose \`waitingOn\` is a sentence saying what you wait for and whose \`until\` is 30 minutes ahead, then look again.`;

/** The rules of a stacked step, each worded for the step `step` of the brief `brief`: the rules of any stacked run (`stackText` in `worker-files.ts`), said of the step before it. */
const RULES: readonly StepRule[] = [
  ({ base, worktreeCommand }, step) => `Make your worktree from step ${base.step}'s branch: \`${worktreeCommand} ${base.repo} --from ${base.branch} --step ${step}\`. It makes your branch, \`<the ticket's branch>-step-${step}\`, from the pushed copy of that branch, in the worktree step ${base.step} left. Check the branch first: \`gh pr view ${base.url} --json headRefName\`, and use that one where it differs.`,
  waitForMergeRule,
  () => "Run no `gh stack` command: the hook refuses them all.",
  ({ base }) => `Say in your pull request body that it was built on step ${base.step}'s pull request ${base.url}.`,
  ({ base }) => `Step ${base.step}'s branch may move while you work, as its review is answered. Never rebase it, merge it in, or force-push while you work: atomaut merges that branch into yours for you after you stop. The one exception is the merge of its final head in item 2 once it has merged. If atomaut's merge conflicts, a round after that starts with the conflict, and that round merges the branch in by hand. If \`git fetch\` shows that branch rewritten, that is expected: finish your work.`,
  ({ base }) => `${onlyOpenStack(base.step)}: once that one has merged, atomaut retargets yours to the default branch itself. It then merges the default branch into yours. If that conflicts, you get a conflict round that names the pull request that merged: merge the default branch in, keep both changes, re-run the checks and push. Until it retargets, your pull request's base can be a stale branch. That is expected, not a failure: do not retarget, rebase, push or merge to fix it.`,
  ({ base }) => `${onlyOpenStack(base.step)}: a stacked step needs no person to merge: once your pull request is approved, its required checks are green and step ${base.step}'s has merged, the arm bot merges it with GitHub's stack merge. Never unstack a stack: that is the person's, and the hook refuses it.`,
];

/** What the section says has become of the pull request of `base`, which has not merged. */
const reviewState = (base: StepBase): string => (base.ended === "closed" ? "was in review (it has since been closed without merging)" : "is still in review");

/** The steps `steps` of a plan stacked on `base`, one line each: the pull requests that finished it, and where they stand. */
const doneLines = (steps: readonly MergedStep[], base: StepBase): string => steps.map((done) => doneLine(done, base)).join("\n");

/** The line of the step `done` in that list, as seen from `base`. */
function doneLine(done: MergedStep, base: StepBase): string {
  const { step, of, prs, counted } = done;
  return `- step ${step} of ${of}${stepState(done, base)}: ${prs.join(", ") || "no pull request recorded"}${counted ? " (counted by the board: the Partial line named no step)" : ""}`;
}

/** Where the pull requests `prs` of a step stand, seen from the stacked `base`: closed without merging, still `open`, or merged. */
function stepState({ prs, open }: MergedStep, base: StepBase): string {
  if (base.ended === "closed" && prs.includes(base.url)) return ", closed without merging";
  return open ? ", open, in review" : ", merged";
}

/**
 * The section for a step the board queued while the pull request of the step before it is still in review (A11-557), which replaces the one for steps already merged: the step before is open, not merged, and this step, the one after the last of `brief`'s steps, is built
 * on its branch, and its own pull request opens on the default branch once that one has merged. The rules are those of any stacked run: never rebase or force-push, atomaut merges a moved base in, and atomaut retargets the pull request when the one below merges. PURE.
 */
export function stackedStepText(brief: StackedStepBrief): string {
  const { base, steps } = brief;
  const last = steps.at(-1);
  const step = (last?.step ?? base.step) + 1;
  const rules = RULES.map((rule, at) => `${at + 1}. ${rule(brief, step)}`).join("\n");
  return `\n## Steps in review: you are stacked on step ${base.step}\n\nThis ticket's plan has numbered steps, one pull request each. The board queued you while the pull request of step ${base.step} ${reviewState(base)}, and built you on its branch \`${base.branch}\` (the pull request is ${base.url}). These steps are done:\n\n${doneLines(steps, base)}\n\nThis run does step ${step} of ${last?.of ?? step}, and only that step.\n\n${rules}\n`;
}
