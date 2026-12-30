/**
 * One arm's rows summed up.
 */

import type { RowMeasures } from "../haiku-tier-report.types.ts";

export const MIN_RATE_ROWS = 8;

export const PERCENT = 100;

export type Summary = ReturnType<typeof summarise>;

export const rateText = (n: number, rate: number): string => (n < MIN_RATE_ROWS ? `n=${n}, not a rate` : `${(rate * PERCENT).toFixed(0)}% (n=${n})`);

export function summarise(rows: RowMeasures[]) {
  const merged = rows.filter((row) => row.merged);
  const priced = rows.filter((row) => row.turns > 0);
  return { n: rows.length, nMerged: merged.length,
    firstPassRate: merged.length === 0 ? null : merged.filter((row) => row.rejections === 0).length / merged.length,
    meanRejections: merged.length === 0 ? null : merged.reduce((sum, row) => sum + row.rejections, 0) / merged.length,
    mostCompactions: Math.max(0, ...rows.map((row) => row.compactions)), oversize: rows.reduce((sum, row) => sum + row.oversize, 0),
    nCost: priced.length, floors: priced.filter((row) => row.unpriced > 0).length, medianCostUsd: median(priced.map((row) => row.costUsd)),
    medianTurns: median(rows.map((row) => row.turns)) };
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
