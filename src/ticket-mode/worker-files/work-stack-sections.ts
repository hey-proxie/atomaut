// @ts-check

/**
 * The work brief's sections on what a run is stacked on or waits for: the blockers, the stack of branches it builds on, the plan steps already merged, and the tickets whose work merged before it.
 */

import type { Blocker } from "../../plugins/contracts/tracker-records.types.ts";
import type { OverlapStackRecord } from "../board-view/file-holds/overlap-stack.types.ts";
import type { StackBase } from "../board-view/pull-status-and-notes/blocker-stacking.types.ts";
import type { MergedStep } from "../board-view/steps/plan-steps.types.ts";
import { passOfRun } from "../board-view/steps/plan-steps/card-lines.ts";
import { doesNeverFinish } from "../board-view/waits-on.ts";
import type { Finding } from "../brief-text/brief-ticket-text.types.ts";
import { repeatingPassText } from "../brief-text/plan-step/repeating-pass-text.ts";
import { BRING_IN_MERGED_WORK, stackedStepText } from "../brief-text/plan-step/stacked-step-text.ts";
import { stepPartText } from "../brief-text/plan-step/step-part-text.ts";
import type { Continues } from "../queue/queue-entries-and-outcomes.ts";
import type { StackBasesInput, StackOverlapInput, StackRepositoryInput, StackStepInput } from "./work-stack-sections.types.ts";

/**
 * One stacked base as the brief lists it: its pull request when it has one, or its pushed branch when it has none yet. PURE.
 * @param base one blocker the run is stacked on
 * @param base.key the blocker's ticket key
 * @param base.url the blocker's pull request, or null when it has none yet
 * @param base.repo the repository its branch is pushed in
 * @param base.branch the branch the run builds on
 */
const stackLine = ({ key, url, repo, branch }: StackBase): string => (url === null
  ? `- ${key}: its branch \`${branch}\` is pushed in \`${repo}\`; there is no pull request yet`
  : `- ${key}: ${url}, on branch \`${branch}\``);

/**
 * The section naming the work that merged before a run a person's Queue started for what remains of a merged partial run, when no numbered step names it (HEY-225), or nothing for any other run: `continues` is what merged and what remains, and `key` is the ticket's. The worker builds only what the last run declared remained. A further part of a step (HEY-353) is told of that step's merged parts instead. A pass of a repeating step (HEY-301) is told how to end instead, with `closing`, the word that completes the ticket.
 */
export function continuesText(continues: Continues | undefined, key: string, closing: string): string {
  if (continues === undefined) return "";
  const pass = passOfRun({ continues });
  if (pass !== null) return repeatingPassText(pass, continues.prs, { key, closing });
  return continues.part === undefined ? remainderText(continues, key) : stepPartText(continues.part, continues.prs, { key, closing });
}

/** The section of {@link continuesText} for what a person queued: the pull requests that merged (`prs`) of the ticket `key`, and what the last run declared remained (`remains`). */
function remainderText({ prs, remains }: Continues, key: string): string {
  const merged = prs.map((url) => `- ${url}`).join("\n") || "- no pull request recorded";
  return `
## What already merged

The pull requests of an earlier run of this ticket merged. A person queued this run for what remains:

${merged}

What remains, as the last run declared: ${remains}. Build only that. If it is a numbered step of the plan, name it \`step <N> of <M>\` in your \`Partial:\` line, or say \`Closes ${key}\` when it finishes the ticket.
`;
}

/**
 * The section naming the plan steps already merged, or nothing for a run that is not a later step (A11-168). The board queued this run when a `Partial` pull request of the
 * ticket merged: its worktree is the earlier step's branch, whose pull request is merged, so the worker brings the default branch into it and opens a NEW pull request. A run stacked on the pull request of the step before it (`stack`, A11-557) that has not merged, open or closed, is given {@link stackedStepText} instead.
 * @param steps the plan steps already merged
 * @param stack the stacked base the run builds on, when it is stacked, with the command the brief gives
 */
export function stepsText(steps: readonly MergedStep[], stack: Readonly<StackStepInput>): string {
  const last = steps.at(-1);
  if (last === undefined) return "";
  if (stack.base !== undefined && stack.base.ended !== "merged") return stackedStepText({ steps, base: stack.base, worktreeCommand: stack.worktreeCommand });
  return `${mergedStepsText(steps, last)}${builtBeforeMergeText(stack.base, last)}`;
}

function mergedStepsText(steps: readonly MergedStep[], last: MergedStep): string {
  const merged = steps.map(({ step, of, prs, counted }) => `- step ${step} of ${of}: ${prs.join(", ") || "no pull request recorded"}${counted ? " (counted by the board: the Partial line named no step)" : ""}`).join("\n");
  return `
## Steps already merged

This ticket's plan has numbered steps, one pull request each. The board queued you when the pull request of an earlier step merged. These steps are merged already:

${merged}

This run does step ${last.step + 1} of ${last.of}, and only that step. The worktree \`ticket:worktree\` gives you is the earlier step's branch, whose pull request merged: before you start, bring it up to date with \`git fetch origin && git merge origin/<the repository's default branch>\`, then open a NEW pull request from it for your step. Do not push to the merged pull request.
${countingText(last)}`;
}

/**
 * What a new worker of a step that started stacked is told once the step below has merged, which is the only way its `base` reaches here: an earlier worker may have left unpublished work on the step's own branch, which lacks the final head of `base`. Nothing for any other run, `last` being the last step done.
 */
function builtBeforeMergeText(base: StackStepInput["base"], last: MergedStep): string {
  if (base?.started !== true || base.step !== last.step) return "";
  return `\nAn earlier worker of this run may have built step ${last.step + 1} on step ${base.step}'s branch before its pull request ${base.url} merged. If your worktree is on \`<the ticket's branch>-step-${last.step + 1}\`, keep that work: before you go on, ${BRING_IN_MERGED_WORK} Open a pull request from that branch if it has none.\n`;
}

function countingText(last: MergedStep): string {
  if (!last.counted) return "";
  return `\nThe Partial line of step ${last.step}'s pull request named no step, so the board counted it as step ${last.step} of ${last.of}. Check the merged pull requests above against the plan before you start, do the first step none of them did, and name it \`step <N> of <M>\` in your \`Partial:\` line.\n`;
}

/**
 * The section naming the blockers this run is stacked on, or nothing for a run stacked on none. Each has its branch pushed in the repository where the run's
 * plan puts its work (A11-116), and an open pull request there when it has one: the worker branches from the branch, and bases its own pull request on it,
 * with or without that one. The branch is the tracker's, which a person may not have used, so the worker checks it.
 * @param given the section's inputs, as one object
 * @param given.bases the blockers the run is stacked on, each with its branch
 * @param given.worktreeCommand the command that makes a worktree, short of the repository's name
 * @param given.overlap the run this one is stacked on for the files they share, when it is
 */
export function stackText({ bases, worktreeCommand, overlap }: StackBasesInput): string {
  const [first] = bases;
  if (first === undefined) return "";
  const { repo } = first;
  return `${stackListText({ bases, repo, overlap })}${stackRulesText({ repo, worktreeCommand, overlap })}`;
}

function stackListText({ bases, repo, overlap }: StackOverlapInput): string {
  return `
## Stack on the work you wait for

These tickets${overlap === undefined ? " block this one and" : ""} are not merged yet. Each has its branch pushed to \`${repo}\`, where your plan puts this ticket's work:

${bases.map(stackLine).join("\n")}
`;
}

/** What a stacked run is told of its pull request: none until the one it builds on has merged, how it waits for that, and what it brings in then. */
const WAIT_FOR_MERGE_RULES = `2. Open no pull request while the pull request of the branch you build on is open, or before it has one: your diff would carry that unreviewed work, and an approval of yours would merge it. This changes when you take the pull request step below.
   - When your work is ready, push your branch (\`git push -u origin HEAD\`), so a ticket that waits for yours can start, and end the round with a \`working\` outcome, \`"waitingOn": [{ "pullRequest": "<its pull request url>", "until": "merged" }]\`, and an \`until\` time.
   - If the branch has no pull request yet, look with \`gh pr list --head <branch> --state all\`. If there is still none, end with a \`working\` outcome whose \`waitingOn\` is a sentence saying what you wait for and whose \`until\` is 30 minutes ahead, then look again.
   - Once it has merged, ${BRING_IN_MERGED_WORK} Read the merged pull request's body for anything it found that changes your work. Re-run the checks, then take the pull request step below as written, with no \`--base\` (HEY-184). Never rebase or force-push.
   - If it was closed without merging, look for the replacement pull request of that ticket. If there is none, wait on \`{ "ticket": "<KEY>", "until": "done" }\`.
`;

/** What a stacked run is told only of a stack that is already open, which drains through the retarget and the stack merge. */
const OPEN_STACK_RULES = `6. Only if your pull request was already open while the one it builds on was still open: once that one has merged, atomaut retargets yours to the default branch itself. It then merges the default branch into yours. If that conflicts, you get a conflict round that names the pull request that merged: merge the default branch in, keep both changes, re-run the checks and push. Until it retargets, or when that pull request's branch was merged without being deleted, your pull request's base can be a stale branch. That is expected, not a failure: do not retarget, rebase, push or merge to fix it.
7. Only for such an already open stack: a stacked step needs no person to merge: once your pull request is approved, its required checks are green and the ones below it have merged, the arm bot merges it with GitHub's stack merge, up to yours and no further, and the board hands it back to the arm bot when needed. Never unstack a stack, since another ticket builds on it: \`gh stack unstack\` is the person's, and the hook refuses it.
`;

function stackRulesText({ repo, worktreeCommand, overlap }: StackRepositoryInput): string {
  return `
1. Build on the one your plan says this ticket builds on, or on the last one listed when the plan does not say. Make your worktree from its branch: \`${worktreeCommand} ${repo} --from <branch>\`. Check the branch first: with its pull request, \`gh pr view <its pull request url> --json headRefName\`, and use that one where it differs from the branch above; with none, \`git ls-remote origin <branch>\`. If the command gives you back a worktree an earlier run made, it ignored \`--from\`: bring the branch in with \`git fetch origin <branch> && git merge FETCH_HEAD\`. Build, test and commit there.
${WAIT_FOR_MERGE_RULES}3. Run no \`gh stack\` command: the hook refuses them all.
4. Say in your pull request body which branch, and which pull request if there is one, yours was built on.
5. The branch you build on may move while you work. Never rebase it, merge it in, or force-push while you work: atomaut merges that branch into yours for you after you stop. The two exceptions are the merge into an earlier worktree in item 1, and the merge of its final head in item 2 once it has merged. If atomaut's merge conflicts, a round after that starts with the conflict, and that round merges the branch in by hand. If \`git fetch\` shows that branch rewritten, that is expected: finish your work.
${OPEN_STACK_RULES}${overlapText(overlap)}`;
}

/**
 * What the brief says when the run is stacked on a run whose files overlap its own and not on a blocker (A11-374): that run does not block this ticket, the board stacked this one on it so the two do not conflict when they merge, and the other runs it overlaps
 * that it could have stacked on instead, with their branches, which the worker brings in only if its work needs them. PURE.
 * @param overlap the run this one is stacked on for the files they share, or undefined for none
 */
function overlapText(overlap: OverlapStackRecord | undefined): string {
  if (overlap === undefined) return "";
  const files = overlap.shared === null ? "files in the same repository, not known yet" : `\`${overlap.shared}\`, which this ticket changes too`;
  const others = overlap.others.map(({ key, branch }) => `\n${key} also touches files you will change, on branch \`${branch}\`. Merge it into your branch only if your work needs it; otherwise leave it, and the board restacks you as the stack below merges.`).join("");
  return `\n${overlap.key} does not block this ticket. It changes ${files}, so the board stacked this one on it: the two merge in order, and each conflict is resolved once.${others}\n`;
}

/**
 * The section naming the tickets that blocked this one, or nothing for a ticket that had none. A blocker's merge can come minutes before the
 * release it feeds, such as a package version, so the worker checks the release is out rather than finding it missing. A blocker that will never
 * finish (canceled, a duplicate) was not waited for (A11-497): it is named apart, so the worker does not rely on its work.
 * @param blockers the tickets this one waited on
 * @param findings the saved files of what the blockers' merged pull requests found
 */
export function blockersText(blockers: readonly Blocker[], findings: readonly Finding[] = []): string {
  if (blockers.length === 0) return "";
  const waited = blockers.filter(({ state }) => !doesNeverFinish(state));
  const gone = blockers.filter(({ state }) => doesNeverFinish(state));
  return `
## Tickets that blocked this one
${waitedBlockersText(waited)}${goneBlockersText(gone)}${findings.length === 0 ? "" : `\nWhat their merged pull requests found is saved in these files. Read each: it may change how this ticket is worked.\n\n${findings.map(({ key, number, file }) => `- \`${file}\` (${key}, #${number})`).join("\n")}\n`}`;
}


function waitedBlockersText(waited: readonly Blocker[]): string {
  if (waited.length === 0) return "";
  return `
This ticket waited until each of these was done:

${waited.map((blocker) => `- ${blocker.key}, ${blocker.status}: ${blockerPullsText(blocker)}`).join("\n")}

If your work depends on something one of them releases, such as a new package version, check that the release is out before you rely on it, for example with \`gh release list --repo <owner>/<repo>\` or the package registry. A release can follow its merge by some minutes: wait for it rather than fail.
`;
}

function blockerPullsText(blocker: Blocker): string {
  return Object.entries(blocker.pulls).map(([url, state]) => `${url} (${state})`).join(", ") || "no pull request linked";
}

function goneBlockersText(gone: readonly Blocker[]): string {
  if (gone.length === 0) return "";
  return `
This ticket did not wait for these, because they will never finish. Do not rely on their work:

${gone.map((blocker) => `- ${blocker.key}, ${blocker.status}`).join("\n")}
`;
}
