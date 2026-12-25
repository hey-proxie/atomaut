/**
 * The plain code-unit order of two strings, which is the order `Array#sort()` gives with no comparator. `localeCompare` orders some strings differently.
 * @param a the first string
 * @param b the second string
 */
export const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : Number(a > b));
