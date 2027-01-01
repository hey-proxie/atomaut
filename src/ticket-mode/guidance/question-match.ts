// @ts-check
/**
 * Whether two questions are the same one asked again: by their words alone, with no model. A miss asks a person, which is what happens with no decision at all. PURE.
 */

/** The share of the two questions' words they must have in common. */
const SAME_AT = 0.8;

/**
 * Whether the two questions overlap enough to be one: the words both have, over the words either has.
 * @param first one question
 * @param second the other
 */
export function isSameQuestion(first: string, second: string): boolean {
  return questionShare(first, second) >= SAME_AT;
}

/**
 * The words both questions have, over the words either has: 0 to 1. PURE.
 * @param first one question
 * @param second the other
 */
export function questionShare(first: string, second: string): number {
  const [ours, theirs] = [wordsOf(first), wordsOf(second)];
  const shared = ours.intersection(theirs).size;
  return shared === 0 ? 0 : shared / ours.union(theirs).size;
}

/**
 * The words of `question` once case, numbers and ticket keys are gone. PURE.
 * @param question the question as it was asked
 */
function wordsOf(question: string): ReadonlySet<string> {
  const unkeyed = question.replaceAll(/\b[A-Z][A-Z0-9]*-\d+\b/g, " ");
  return new Set(unkeyed.toLowerCase().split(/[^\p{L}]+/u).filter((word) => word !== ""));
}
