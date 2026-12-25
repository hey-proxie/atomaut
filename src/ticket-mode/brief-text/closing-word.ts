// @ts-check
import type { PlanStep } from "../board-view/plan-steps.ts";
import type { PullState } from "../ticket-source/source.ts";
import { declaredRemains } from "../queue/queue-entries-and-outcomes.ts";
import { doesSayCompletesOnMerge, doesSayNothingRemain } from "../ticket-source/ticket-references.ts";
import type { ReviewClosing } from "../../plugins/contracts/reviewer.ts";

/** One other pull request of the run that holds the one reviewed: its url and its state. */
export type Sibling = Readonly<{ url: string; state: PullState }>;

/** A pull request whose body names no step is a one-step ticket's. */
const ONE_STEP: PlanStep = { step: 1, of: 1 };

/**
 * The word the pull request names ticket `key` with: `refs` when it finishes a step that is not the plan's last, its `Partial:` words (`partial`, null for no such line) leave the ticket to do, or another pull request of the run is
 * still open; else `closes`. `open` and `merged` name the `siblings` in each state, so the reviewer can say which. A pull request whose step is unknown (`step` null) is a one-step ticket's. PURE.
 * A closing word on the first pull request to merge would complete the ticket with the rest still open, so a step done by several pull requests says Refs on each but the last to merge. The reviewer cannot read the tracker or the other pull requests' states, so the siblings are worked out here.
 * @param given the pull request's facts
 * @param given.key the ticket's key
 * @param given.step the plan step the pull request finishes, null when unknown
 * @param given.partial the body's `Partial:` words, null for no such line
 * @param given.siblings the other pull requests of the run that hold the one reviewed
 */
export function closingWordOf({ key, step, partial, siblings }: Readonly<{ key: string; step: PlanStep | null; partial: string | null; siblings: readonly Sibling[] }>): ReviewClosing {
  const finished = step ?? ONE_STEP;
  const open = siblings.filter(({ state }) => state === "open").map(({ url }) => url);
  const merged = siblings.filter(({ state }) => state === "merged").map(({ url }) => url);
  const isUnfinished = finished.step < finished.of || leavesTicketOpen(partial);
  return { key, word: isUnfinished || open.length > 0 ? "refs" : "closes", open, merged };
}

/**
 * Whether `words`, a `Partial:` line's (null for a body with no such line), leave the ticket to do, so its pull request says Refs whatever the step count. An open-ended loop's passes name no `step N of M`, and were each reviewed as the closing one.
 * Three lines do not say that, and are read as the board reads them after the merge: a template's placeholder, which declares nothing, one that says the ticket completes once pull requests have merged, and one that says nothing remains. PURE.
 * @param words the `Partial:` line's words, null for a body with no such line
 */
export const leavesTicketOpen = (words: string | null): boolean => words !== null && declaredRemains(words) !== null && !doesSayCompletesOnMerge(words) && !doesSayNothingRemain(words);
