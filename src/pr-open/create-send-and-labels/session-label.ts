/**
 * The session label of a created pull request: which session it names, the label made when the repository lacks it, and the warning when it cannot be applied.
 */
import { rows } from "../../plugins/rows.ts";
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import { flagAfter, messageOf } from "../invocation-arguments.ts";
import { isOwnerSession } from "../tree-and-author-refusals/create-only-refusals.ts";
import type { EnsureLabelSeams, LabelAfterCreateInput, LabelCreatedInput, LabelWarnInput } from "./session-label.types.ts";

/** What a session label made by pr-open says it is for. */
const SESSION_LABEL_DESCRIPTION = "The session that owns the pull request (pr:open)";

/**
 * The owner label after a create, moved out of `sendToGitHub` unchanged but for `ensureLabel`.
 *
 * WARNED, NEVER EXIT 3, AND THAT ASYMMETRY IS THE POINT. An arm that fails leaves a PR that will not
 * merge -- a caller must know. A label that fails leaves a PR that is merely unroutable, which is the
 * state every PR was in before this existed; turning that into EXIT_LANDED_THEN_FAILED would make an
 * author retry, or worse hand-fix, a create that entirely succeeded. The line still prints, because a
 * silently unlabelled PR is how this defect survived 20 merges unnoticed.
 * @param mode the operation, `create` or `edit`
 * @param rest the args handed to `gh pr <mode>`
 * @param dependencies the send's run and err seams, the owner, the label reader, and the branch
 * @param dependencies.run runs one `gh` call
 * @param dependencies.err prints a line
 * @param dependencies.owner the session to label with, or null
 * @param dependencies.labelExists answers whether the repository has a label
 * @param dependencies.branch the branch the create was made from
 */
export function labelCreatedPr(mode: string, rest: string[], { run, err, owner, labelExists, branch }: LabelCreatedInput) {
  const labelSteps = labelAfterCreate(mode, rest, { owner, branch });
  for (const commandArguments of labelSteps) {
    labelOrWarn(commandArguments, { run, err, owner, labelExists, rest });
  }
}

/**
 * THE SESSION LABEL BELONGS ON THE PR AT CREATION, NOT AT ARM -- and arming is the LAST thing that happens.
 *
 * `arm-pr.ts`'s `labelArmedPr` already copies a row's `session:*` onto the PR, but only when the PR is
 * armed (green AND convinced) and only via `closedRowNumbers(prBody)`. Both conditions fail on exactly the
 * population that needs routing:
 *
 *   - A PR that goes RED BEFORE IT IS EVER ARMED is unlabelled BY CONSTRUCTION. The label lands when the PR
 *     is about to merge -- when nobody needs to be told whose it is -- and is missing while it is stuck.
 *   - A PR declaring `Closes: none -- <reason>` (an accepted, merge-blocking-compliant declaration) names no
 *     row at all, so `closedRowNumbers` returns `[]` and `labelArmedPr` returns early. Such a PR is
 *     PERMANENTLY unroutable.
 *
 * Measured 2026-09-21: 11 of the last 20 merged PRs carried no `session:*` label. #1844 -- `orchestrator`'s
 * own nightly-batch scheduler -- went red with no label, so `work-gate.ts`'s `failingChecksOrder` fell back
 * to `product-manager`, whose entire job on that order is to find out whose PR it is and hand it back: an
 * extra session, an extra turn and an extra tick of latency, for a fact that was on disk the whole time.
 *
 * THE FACT IS ALREADY WRITTEN DOWN. `.a11y-owner` in the worktree root names the session that owns this
 * tree (#1128), `pr:open` runs from that tree, and 84 of the 93 worktrees on the agent host carry one. This
 * reads it -- it does not ask anyone to remember anything, which is the only kind of fix that has held in
 * this repository.
 *
 * NOTHING IS INVENTED. An unstamped tree yields no label rather than a guessed one -- `worktree-owner.ts`'s
 * own ruling, that a stamp naming nobody is worse than no stamp, applies with more force here because the
 * wrong session would then be woken for every red check. A retired or unknown owner is likewise refused,
 * for #1000's reason: a claim on the attribution record that no live session can answer for.
 *
 * @param mode the string
 * @param rest the args handed to `gh pr <mode>`
 * @param options the worktree's stamped session, and the tree's own branch
 * @param options.owner the worktree's stamped session, or null when nobody stamped it
 * @param options.branch the tree's own branch, which the create was made from
 */
export function labelAfterCreate(mode: string, rest: string[], { owner, branch }: LabelAfterCreateInput): string[][] {
  if (mode !== "create" || owner === null || !isOwnerSession(owner)) return [];
  return rows().labelArgumentsAfterCreate({ rest, branch, label: `${SESSION_PREFIX}${owner}` });
}

function labelOrWarn(commandArguments: string[], { run, err, owner, labelExists, rest }: LabelWarnInput): void {
  try {
    ensureLabel(`${SESSION_PREFIX}${owner}`, { run, labelExists, repo: flagAfter(rest, "--repo") });
    run(commandArguments);
  } catch (error) {
    err(`pr-open: the PR was created but labelling it failed -- ${messageOf(error)}\n`
      + `  It carries no \`${SESSION_PREFIX}*\` label, so a red check on it wakes product-manager rather than its `
      + `author. Apply it by hand: \`gh pr edit <n> --add-label ${SESSION_PREFIX}${owner}\`.\n`);
  }
}

/**
 * #3639: `gh pr edit --add-label X` of a label the repository does not have is "not found" (read on
 * `session:worker-3510` in agent-org, 2026-10-05), and atomaut has none of the product repository's labels until
 * somebody makes them. So the label is MADE here when GitHub says it is absent. A failure to ask, or to create,
 * propagates to `labelCreatedPr`'s warning rather than being swallowed: the same outage as the missing label.
 * OFF when `labelExists` is not wired, like `rowBody`: the tests call `main` directly and must not reach `gh`.
 * @param name the label's name
 * @param dependencies the run seam, the label reader and the repository
 * @param dependencies.run runs one `gh` call
 * @param dependencies.labelExists answers whether the repository has the label
 * @param dependencies.repo the repository, or null for the default
 */
function ensureLabel(name: string, { run, labelExists, repo }: EnsureLabelSeams) {
  if (labelExists === undefined || labelExists(name, ...(repo === null ? [] : [repo]))) return;
  run(rows().labelCreateArguments({ name, description: SESSION_LABEL_DESCRIPTION, repo }));
}
