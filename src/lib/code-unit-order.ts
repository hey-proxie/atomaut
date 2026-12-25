/**
 * Orders two strings by their code units, the order the default `sort()` gives, so that a `toSorted` keeps the order a plain sort made.
 * @param left the string that sorts first when it is smaller
 * @param right the string it is compared with
 */
export function byCodeUnit(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
