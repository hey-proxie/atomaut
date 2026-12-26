/**
 * One miss alone is what a busy host does to a read or a check that is usually quick, and it is asked again: it is logged as information, and only the second in a row is an error.
 * @module
 */
import { levelLine } from "./level-line.ts";
import type { Miss, Misses, MissWords } from "./misses-in-a-row.types.ts";

/** How many misses of one name in a row are logged as an error. */
const MISSES_FOR_AN_ERROR = 2;

/**
 * Counts one more miss in a row of `name` into `misses`. The first is `words.first` as information, the second `words.again` as an error that says it is the second, and later ones say nothing until the name has answered again.
 * @param misses the counts, changed here
 * @param name what missed
 * @param words what to say of the miss
 */
export function countMiss(misses: Misses, name: string, words: MissWords): Miss {
  const count = (misses.get(name) ?? 0) + 1;
  misses.set(name, count);
  if (count === 1) return { isFirst: true, line: levelLine(words.first, "info") };
  return { isFirst: false, line: count === MISSES_FOR_AN_ERROR ? `${words.again} (${count} times in a row)` : null };
}

/**
 * Forgets the misses of `name`, which answered: its next miss is a first one.
 * @param misses the counts, changed here
 * @param name what answered
 */
export const forgetMisses = (misses: Misses, name: string): void => { misses.delete(name); };
