/** Which reviewer labels are the instance of one pull request, and which two standing names are retired. */
import { isReviewerKey } from "../../herdr-agents/derived-name.ts";
import type { ReviewerInstance } from "./reviewer-instance.types.ts";

/**
 * The two standing panes #2401 retires as the review path. Their names stay VALID ON HISTORY: a status
 * naming one on a commit stamped before {@link PER_PR_REVIEWERS_FROM} is what the org did under the rule
 * then in force, and reading it as a violation of today's would make every merged pull request's record
 * accuse a reviewer of obeying the previous rule.
 */
export const RETIRED_REVIEWERS = Object.freeze(["reviewer", "reviewer-2"]);

/**
 * The pull request number of a PRIMARY-project reviewer instance label, or `null` for anything else -- including
 * `reviewer-agent-org-12`, whose number alone would name the wrong pull request. A caller that must act on the
 * pull request asks {@link reviewerInstance}, which says which repository it is in.
 * @param label The reviewer instance label to read.
 * @returns
 */
export function reviewerInstanceNumber(label: string): number | null {
  const instance = reviewerInstance(label);
  return instance === null || instance.key !== "" ? null : instance.number;
}

/**
 * The repository key and pull request a reviewer INSTANCE label belongs to, or `null` when the label is not one.
 * The key is read FROM THE RIGHT -- a name is `reviewer-<key>-<n>` and a key never ends in `-<digits>` -- so
 * `reviewer-agent-org-12` is key `agent-org`, number 12 and never anything else.
 *
 * `reviewer-2` IS NOT ONE, though it matches the shape: it is the retired standing pane (`RETIRED_REVIEWERS`,
 * `sessions.json`'s `retired`), and treating it as PR 2's instance would let the teardown close a pane this
 * row promises to leave running and would count it against the ceiling. Pull request 2 closed long ago. The
 * retirement is of that ONE name: `reviewer-agent-org-2` is an ordinary instance.
 *
 * A key that ends in `-<digits>` would make this name parse two ways (`project-config.ts` refuses one at the only place a key
 * enters), so a label of that shape is no instance of any declared repository.
 * @param label The reviewer instance label to read.
 * @returns
 */
export function reviewerInstance(label: string): ReviewerInstance | null {
  const match = /^reviewer-(?:(.+)-)?([1-9][0-9]*)$/.exec(label);
  if (match === null || RETIRED_REVIEWERS.includes(label)) return null;
  const key = match[1] ?? "";
  if (key !== "" && !isReviewerKey(key)) return null;
  return { key, number: Number(match[2]) };
}
