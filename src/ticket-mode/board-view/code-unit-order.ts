/**
 * The order the plain `.sort()` gives strings: by UTF-16 code unit, so `B` sorts before `a`. Use it wherever a list of strings was sorted with the default order.
 * A copy of `org-health/code-unit-order.ts`, kept here because the board's folder may not import row mode (`check:changed` would select its tests).
 * @param left the first string
 * @param right the second string
 * @returns a negative number when `left` comes first, a positive one when `right` does, and 0 when they are the same
 */
export function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}
