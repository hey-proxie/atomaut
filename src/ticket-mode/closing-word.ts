// @ts-check
// module: the word a pull request names its ticket with, `Refs` or `Closes` (PURE) -- worked out from its plan step and the run's other pull requests, so the reviewer judges it the same way on each of them (A11-274)
//
// THE LAST PULL REQUEST TO MERGE SAYS CLOSES, AND EVERY OTHER SAYS REFS. That is the chairman's rule for A11-253 (its Decisions, 2026-10-25): a step done by several pull requests across repositories names its
// ticket `Refs` on each but the last to merge, since a closing word on the first to merge would complete the ticket with the rest still open. The reviewer cannot read the tracker or the other pull requests' states,
// and judged the word by the pull request alone: eight siblings were approved with `Refs A11-253` and a11ign.github.io#3 was blocked for it. A closed sibling that never merged is neither open nor merged, and decides nothing.

import type { PlanStep } from "./board-view/plan-steps.ts";
import type { PullState } from "./source.ts";
import { declaredRemains } from "./queue/queue-entries-and-outcomes.ts";
import { saysCompletesOnMerge, saysNothingRemains } from "./ticket-references.ts";
import type { ReviewClosing } from "../plugins/contracts/reviewer.ts";

/** One other pull request of the run that holds the one reviewed: its url and its state. */
export type Sibling = Readonly<{ url: string; state: PullState }>;

/** A pull request whose body names no step is a one-step ticket's. */
const ONE_STEP: PlanStep = { step: 1, of: 1 };

/**
 * The word the pull request names ticket `key` with: `refs` when it finishes a step that is not the plan's last, its `Partial:` words (`partial`, null for no such line) leave the ticket to do, or another pull request of the run is
 * still open; else `closes`. `open` and `merged` name the `siblings` in each state, so the reviewer can say which. A pull request whose step is unknown (`step` null) is a one-step ticket's. PURE.
 */
export function closingWordOf({ key, step, partial, siblings }: Readonly<{ key: string; step: PlanStep | null; partial: string | null; siblings: readonly Sibling[] }>): ReviewClosing {
  const finished = step ?? ONE_STEP;
  const open = siblings.filter(({ state }) => state === "open").map(({ url }) => url);
  const merged = siblings.filter(({ state }) => state === "merged").map(({ url }) => url);
  const isUnfinished = finished.step < finished.of || leavesTicketOpen(partial);
  return { key, word: isUnfinished || open.length > 0 ? "refs" : "closes", open, merged };
}

/**
 * Whether `words`, a `Partial:` line's (null for a body with no such line), leave the ticket to do, so its pull request says Refs whatever the step count (HEY-140): an open-ended loop's passes name no `step N of M`, and were each reviewed as the closing one.
 * Three lines do not say that, and are read as the board reads them after the merge: a template's placeholder, which declares nothing, one that says the ticket completes once pull requests have merged (A11-394), and one that
 * says nothing remains (A11-239). PURE.
 */
export const leavesTicketOpen = (words: string | null): boolean => words !== null && declaredRemains(words) !== null && !saysCompletesOnMerge(words) && !saysNothingRemains(words);
