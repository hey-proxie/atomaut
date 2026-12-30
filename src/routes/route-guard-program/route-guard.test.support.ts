/** The fixtures the route guard's tests share: decision-log outcome lines, and tiers built from rows. */
import { join } from "node:path";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import type { OutcomeOptions, RowResult, TierRowsOptions } from "../route-guard.types.ts";
import { firstPassByRoute, guardVerdicts } from "./first-pass-guard.ts";
import type { Route } from "./route-starts.ts";
import { routeShares } from "./route-starts.ts";

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const NOW = Date.parse("2026-10-10T12:00:00Z");
/** The report's floor for a readable rate; handed in, as the CLI hands in the report's own `MIN_RATE_ROWS`. */
export const MIN_ROWS = 8;
export const WINDOW = { now: NOW, windowMs: DAY };
const scratch = temporaryDirectoryForFile("route-guard-");
const files = { next: 0 };
export const fresh = (name: string) => {
  files.next += 1;
  return join(scratch, `${name}-${files.next}`);
};

export const outcome = (row: number, route: string, { via, at = NOW - HOUR }: OutcomeOptions) =>
  ({ use: "model-routing", id: `row-${row}`, outcome: `route ${route} window 200k via ${via} (a reason)`, at });
export const provider = (row: number, route: Route, at?: number) => outcome(row, route, { via: "jev", at: at });

export const merged = (rejections = 0): RowResult => ({ merged: true, rejections });
export function reading(parts: ReturnType<typeof tierRows>[]) {
  const starts = parts.flatMap((part) => part.starts);
  const results = new Map(parts.flatMap((part) => [...part.results]));
  return firstPassByRoute(starts, results, MIN_ROWS);
}
/**
 * `rowCount` rows of one route numbered from `from`, `firstPass` of them merged at once and the rest after a rejection.
 * @param route the route the rows are routed to
 * @param from the first row number
 * @param options how many rows there are, and how many of them merge at once
 * @param options.rowCount how many rows there are
 * @param options.firstPass how many of them merge at once
 */
export function tierRows(route: Route, from: number, { rowCount, firstPass }: TierRowsOptions) {
  const starts = Array.from({ length: rowCount }, (_, i) => ({ row: from + i, at: NOW - HOUR, route, via: "jev" }));
  const results = new Map<number, RowResult>(starts.map((start, i) => [start.row, merged(i < firstPass ? 0 : 1)]));
  return { starts, results };
}

export const FIXTURE = (() => {
  const lines = [provider(1, "haiku/high"), outcome(2, "sonnet/high", { via: "refused" })];
  const tiers = reading([tierRows("sonnet/high", 1, { rowCount: 50, firstPass: 50 }), tierRows("sonnet/medium", 100, { rowCount: 50, firstPass: 40 })]);
  return { shares: routeShares(lines, WINDOW), tiers, verdicts: guardVerdicts(tiers, MIN_ROWS), minRows: MIN_ROWS };
})();
