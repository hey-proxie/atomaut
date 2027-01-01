/**
 * The statistics of paired cases, small enough to check by hand. All PURE.
 */

/** A p-value is kept to 18 decimals. It is counted in whole numbers, because 0.5 to the power of more than about 1074 pairs is 0. */
const PRECISION = 10n ** 18n;

/** Student's t for a two-sided 95% interval, by degrees of freedom from 1. Above 30 the value of 30 is used, which only widens the interval. */
const T_95 = [
  12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131,
  2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042,
];

/** All of `values` added up. */
export const total = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0);

/** The mean of `values`, or null of no value. */
export const mean = (values: readonly number[]): number | null => (values.length === 0 ? null : total(values) / values.length);

/** The median of `values`, or null of no value. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

/**
 * The exact two-sided sign test: how likely a split at least this uneven is when a win and a loss are equally likely. Ties are not counted.
 * @param wins the pairs the candidate did better on
 * @param losses the pairs the candidate did worse on
 */
export function signTest(wins: number, losses: number): number {
  const count = BigInt(wins + losses);
  let term = 1n;
  let tail = 0n;
  for (let fewer = 0n; fewer <= BigInt(Math.min(wins, losses)); fewer += 1n) {
    tail += term;
    term = (term * (count - fewer)) / (fewer + 1n);
  }
  return Math.min(1, Number((2n * tail * PRECISION) / 2n ** count) / Number(PRECISION));
}

/**
 * The largest share, at 95%, that a kind of case seen in none of `count` cases can still have. An interval over tied cases has no width, and this is what it leaves open.
 * @param count the cases seen
 */
export const unseenShare = (count: number): number => 1 - 0.05 ** (1 / count);

/**
 * The 95% interval of the mean of paired differences, or null when fewer than two pairs give no spread.
 * @param differences candidate minus baseline, one for each pair
 */
export function interval(differences: readonly number[]): [number, number] | null {
  if (differences.length < 2) return null;
  const centre = mean(differences) as number;
  const variance = total(differences.map((difference) => (difference - centre) ** 2)) / (differences.length - 1);
  const half = T_95[Math.min(differences.length - 1, T_95.length) - 1] * Math.sqrt(variance / differences.length);
  return [centre - half, centre + half];
}
