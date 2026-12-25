// @ts-check
/**
 * The brief's section for a pass of a repeating step that the board queued (HEY-301) -- PURE
 */
import type { RunPass } from "../board-view/plan-steps.types.ts";

/** The ticket's key and the word that completes it. */
type TicketWords = Readonly<{ key: string; closing: string }>;

/**
 * What a pass's worker is told: the `pass` of the `step` it is, what the earlier passes merged (`merged`) and what the last one left (`words`), how to start from the default branch, and the four ways to end. `ticket` is the ticket's `key` and the word that completes it (`closing`).
 */
export function repeatingPassText({ pass, step, words }: RunPass, merged: readonly string[], ticket: TicketWords): string {
  const list = merged.map((url) => `- ${url}`).join("\n") || "- no pull request recorded";
  return `
## A pass of a repeating step

The board queued this run for pass ${pass} of step ${step}, which repeats. The earlier passes merged these pull requests:

${list}

What the last pass said: ${words}
${endingsText({ pass, step }, ticket)}`;
}

/** How the pass `pass` of the step `step` starts and ends, for the ticket whose `key` and completing word (`closing`) are given. */
const endingsText = ({ pass, step }: Pick<RunPass, "pass" | "step">, { key, closing }: TicketWords): string => `
The worktree \`ticket:worktree\` gives you is an earlier run's branch, whose work may have merged: before you start, bring it up to date with \`git fetch origin && git merge origin/<the repository's default branch>\`, then open a NEW pull request. Do not push to a merged or closed pull request. Do ONE pass only, and end it in one of these ways:

- Work remains: \`Partial: pass ${pass} of step ${step} (repeats): <what remains>\`, in the pull request body and as the outcome's \`partial\`. The board queues the next pass when it merges.
- The loop is done and steps follow: \`Partial: step ${step} of <M>\`, or, with no pull request, a \`checked\` outcome with \`"finished": false\` and a \`left\` that begins \`step ${step} of <M>\`.
- The loop is done and nothing follows: \`${closing} ${key}\` in the pull request body, or, with no pull request, a \`checked\` outcome with \`"finished": true\`.
- This pass found nothing to change but the loop goes on: a \`checked\` outcome with \`"finished": false\` and what is left in \`left\`. Three passes in a row that merge nothing ask a person.
`;
