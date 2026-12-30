// @ts-check
/** The refusals about the run and the create itself: whose tree it is sent from, what base it names, whether it is a draft, and whether the local diff was reviewed. */

import type { GitSync } from "../index.types.ts";
import { localReviewCheck } from "../local-review-record.ts";
import { baseRefusal, defaultBranchOf,namedBaseOf } from "../pr-base-rule.ts";
import type { StepVerdict,TicketContext } from "../pr-open-ticket.types.ts";
import { gitOrNull } from "./git-answer.ts";
import type { LocalReviewStepInputs } from "./run-refusals.types.ts";

/**
 * THE OWNER: the run's own tree, on the run's own branch. A tree outside the ticket's folder, or one on another branch, is not the run's, and a
 * pull request sent from it would name the wrong owner. `null` is "go on". The owner is the run itself, so no `session:*` label is made.
 * @param ticket the ticket run's context: its key, folder and branch
 * @param git runs `git` in the tree `pr:open` runs in
 */
export function ownerRefusal(ticket: TicketContext, git: GitSync): string | null {
  if (ticket.treeKey === null) {
    return `pr-open: REFUSED -- this working tree is not a repository's worktree under ${ticket.folder}, so it is not ${ticket.key}'s, and the pull request `
      + `would name no owner (A11-74). Run pr:open from the worktree ticket:worktree made for ${ticket.key}. Nothing was sent to GitHub.`;
  }
  const branch = gitOrNull(git, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch === ticket.branch) return null;
  const where = branch === null ? "a checkout git could not read" : (branch === "HEAD" ? "a detached HEAD" : `\`${branch}\``);
  return `pr-open: REFUSED -- ${ticket.key}'s branch is \`${ticket.branch}\`, but this working tree is on ${where}. Run pr:open from that branch's worktree. `
    + "Nothing was sent to GitHub (A11-74).";
}

/**
 * THE BASE (HEY-184): a ticket run's pull request is based on the repository's default branch, read in the tree `git` runs in. A `--base` among the `rest` of the args handed to `gh pr <mode>` (`mode` is `create` or `edit`) that names another branch makes GitHub treat the pull request as a stack, which it will not
 * auto-merge, so a create or an edit of one is refused and says to rebase onto the default branch. `null` is "go on".
 */
export function ticketBaseRefusal(mode: string, rest: string[], git: GitSync): string | null {
  const named = mode === "create" || mode === "edit" ? namedBaseOf(rest) : null;
  const why = named === null ? null : baseRefusal(named, defaultBranchOf(git));
  return why === null ? null : `pr-open: REFUSED -- ${why} Nothing was sent to GitHub (HEY-184).`;
}

/**
 * THE REVIEW OF THE LOCAL DIFF (A11-440), on a run the pool marked with `tickets.localReview` on: a create needs a review of this tree at its current commit (`localReviewCheck`). Only
 * `create` is asked: an `edit` opens nothing, and the board's own review reads each new head.
 * @param options the review's inputs
 * @param options.mode the `gh pr` subcommand the create runs
 * @param options.body the ticket run's body
 * @param options.ticket the ticket run's context
 * @param options.git runs `git` in the tree
 * @param options.base `base` is the `origin/<base>` the create's diff is read against
 */
export function localReviewStep({ mode, body, ticket, git, base }: LocalReviewStepInputs): StepVerdict {
  if (mode !== "create" || ticket.localReview === undefined) return { refusal: null, note: null };
  return localReviewCheck({ record: ticket.localReview.record, head: gitOrNull(git, ["rev-parse", "HEAD"]), base, body, key: ticket.key });
}

/**
 * THE DRAFT POLICY, from the machine's `tickets.drafts`, which the pool marks beside the run's outcome file: `ready-run` is present when the machine
 * opens pull requests ready, and then `--draft` is refused; otherwise `--draft` is required, as the worker's hook requires it of `gh pr create`.
 * Neither adds the flag, and a create that holds (`--hold`, HEY-561) is a draft on either. `null` is "go on". Only `create` is asked: `edit` has no draft.
 * @param mode the `gh pr` subcommand the create runs
 * @param rest the args handed to `gh pr <mode>`
 * @param ticket the ticket run's context
 */
export function ticketDraftRefusal(mode: string, rest: string[], ticket: TicketContext): string | null {
  if (mode !== "create" || ticket.isHolding === true) return null;
  const isDraft = rest.includes("--draft");
  if (ticket.readyRun) {
    return isDraft ? "pr-open: REFUSED -- `--draft` on a run whose machine opens pull requests ready (`tickets.drafts: false`). Drop `--draft`; the "
      + "reviewer and the merge queue are the gate (A11-74). Nothing was sent to GitHub." : null;
  }
  return isDraft ? null : "pr-open: REFUSED -- open the pull request as a draft: this machine's runs open drafts (`tickets.drafts` is true), so pass "
    + "`--draft`. Nothing was sent to GitHub (A11-74).";
}
