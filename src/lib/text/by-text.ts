/**
 * A comparison of two texts in code-unit order, for `sort` and `toSorted`. PURE.
 * @param first the first text
 * @param second the second text
 */
export const byText = (first: string, second: string): number => {
  if (first < second) return -1;
  return first > second ? 1 : 0;
};
