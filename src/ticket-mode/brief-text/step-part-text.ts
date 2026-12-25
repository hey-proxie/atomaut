// @ts-check
/**
 * The brief's section for a further part of a plan step that the board queued (HEY-353) -- PURE
 */
import type { PlanStep } from "../board-view/plan-steps.types.ts";

/** The ticket's key and the word that completes it. */
type TicketWords = Readonly<{ key: string; closing: string }>;

/**
 * What the worker of a further part is told: the step it is part of (`part`), the pull requests of that step's earlier parts (`merged`), how to start from the default branch, and how to end. `ticket` is the ticket's `key` and the word that completes it (`closing`).
 */
export function stepPartText(part: PlanStep, merged: readonly string[], ticket: TicketWords): string {
  const list = merged.map((url) => `- ${url}`).join("\n") || "- no pull request recorded";
  const { step, of } = part;
  return `
## A further part of step ${step} of ${of}

This run is part of step ${step} of ${of}, which takes more than one pull request. The board queued it when a part merged. These pull requests of step ${step} have merged:

${list}

Read them against the section for step ${step} in the plan, and build only what they leave.
${endingsText(part, ticket)}`;
}

/** How a further part, of the step `part` names, starts and ends, in the words of its `ticket`: the key and the completing word. */
const endingsText = (part: PlanStep, ticket: TicketWords): string => `
The worktree \`ticket:worktree\` gives you is an earlier run's branch, whose pull request merged: before you start, bring it up to date with \`git fetch origin && git merge origin/<the repository's default branch>\`, then open a NEW pull request. Do not push to a merged pull request. End it in one of these ways:

- Step ${part.step} still has work left after your pull request: its body carries both \`Partial: step ${part.step - 1} of ${part.of}; <what remains>\` and \`Part-of: step ${part.step} of ${part.of}\`, and the outcome's \`partial\` has the words of the \`Partial:\` line. The board queues step ${part.step} again when it merges.
- ${finishingText(part, ticket)}
- ${nothingLeftText(part)}
`;

/** How the pull request that finishes the step `step` of `of` is worded, with the ticket's `key` and completing word (`closing`). */
const finishingText = ({ step, of }: PlanStep, { key, closing }: TicketWords): string => (step === of
  ? `Your pull request finishes step ${step}, the last: its body says \`${closing} ${key}\`, with no \`Partial:\` and no \`Part-of:\` line.`
  : `Your pull request finishes step ${step}: its body says \`Partial: step ${step} of ${of}; <what remains>\`, with no \`Part-of:\` line.`);

/** How the run ends when the earlier parts leave nothing of the step `step` of `of` to build. */
const nothingLeftText = ({ step, of }: PlanStep): string => `The merged pull requests leave nothing of step ${step} to build: open no pull request and report none of those above, and end with ${step === of
  ? "a \`checked\` outcome with \`\"finished\": true\`."
  : `a \`checked\` outcome with \`"finished": false\` and a \`left\` that says step ${step} is built and which steps remain.`}`;
