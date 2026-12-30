/**
 * The latest of some times, or null when none is known.
 * @param times the times, in milliseconds, or null where one is not known
 */
export const latestOf = (times: readonly (number | null)[]): number | null => {
  const known = times.filter((at): at is number => at !== null);
  return known.length === 0 ? null : Math.max(...known);
};
