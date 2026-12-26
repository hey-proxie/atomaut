/**
 * Orders two strings by their UTF-16 code units, which is the order of the default sort and not the locale's, so a list sorted with it keeps its order.
 * @param left the first string
 * @param right the second string
 * @returns a negative number when `a` comes first, a positive one when `b` does, and zero when they are equal
 */
export function compareCodeUnits(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
