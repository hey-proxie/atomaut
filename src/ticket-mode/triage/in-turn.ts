// @ts-check
/**
 * Work over a list, a few at once (HEY-675).
 */
import type { Work } from "./in-turn.types.ts";

/** The sessions, and second reads, under way at once. */
const AT_ONCE = 3;

/**
 * `work` over `items`, at most three at once, answered in their order.
 * @param items what is worked through
 * @param work what is done with each
 */
export async function inTurn<Item, Answer>(items: readonly Item[], work: Work<Item, Answer>): Promise<Answer[]> {
  const answers: Answer[] = [];
  const waiting = items.entries();
  const take = async (): Promise<void> => {
    for (const [at, item] of waiting) answers[at] = await work(item, at);
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, take));
  return answers;
}
