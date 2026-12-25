/**
 * Orders two strings by their UTF-16 code units, the order a plain `sort()` gives them: -1, 0 or 1. Use it as a sort's comparator where `localeCompare` would order differently.
 * @param a the first string
 * @param b the second string
 */
export const codeUnitOrder = (a: string, b: string): number => Number(a > b) - Number(a < b);
