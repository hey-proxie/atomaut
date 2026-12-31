// @ts-check
/**
 * Whether two questions are the same one asked again: by their words alone, with no model. A miss asks a person, which is what happens with no decision at all. PURE.
 */

/** The share of the two questions' words they must have in common. */
const SAME_AT = 0.8;

/** The words of `question` once case, numbers and ticket keys are gone. PURE. */
function wordsOf(question: string): ReadonlySet<string> {
  const unkeyed = question.replaceAll(/\b[A-Z][A-Z0-9]*-\d+\b/g, " ");
  return new Set(unkeyed.toLowerCase().split(/[^\p{L}]+/u).filter((word) => word !== ""));
}

/**
 * Whether the two questions overlap enough to be one: the words both have, over the words either has.
 * @param first one question
 * @param second the other
 */
export function isSameQuestion(first: string, second: string): boolean {
  const [a, b] = [wordsOf(first), wordsOf(second)];
  const shared = a.intersection(b).size;
  return shared > 0 && shared / a.union(b).size >= SAME_AT;
}
