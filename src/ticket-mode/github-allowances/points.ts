/**
 * Who spent GitHub's GraphQL points in the last hour, one figure a caller, from the `gh` wrapper's call ledgers, where the board's calls and the workers' both are. The board's queries say their own cost, and each is named by what it reads;
 * the rest share what the allowance's counter moved (`gh-ledger/settle-points.ts`), which is an inference. PURE.
 * @module
 */
import type { LedgerEntry } from "../../gh-ledger/index.types.ts";
import { points, settle } from "../../gh-ledger/settle-points.ts";
import { callerScript } from "../../gh-ledger/top-callers.ts";
import type { Sample } from "../failure-alerts/remote-write.types.ts";
import type { PointLabels } from "./github-allowances.types.ts";

const HOUR_MS = 3_600_000;
/** The most callers of one account sent apart; the rest are summed, so that a passing script does not add a series for ever. */
const MOST_CALLERS = 20;

/**
 * The figures of the points spent in the hour before `now`.
 * @param host the host the figures are of
 * @param entries the ledgers' lines
 * @param now the time in ms
 */
export function pointFigures(host: string, entries: LedgerEntry[], now: number): Sample[] {
  const spent = new Map<string, Map<string, number>>();
  const ofTheHour = settle(entries).filter((entry) => entry.resource.startsWith("graphql") && Date.parse(entry.time) > now - HOUR_MS);
  for (const entry of ofTheHour) count(spent, entry);
  return spent.entries().flatMap(([account, callers]) => samplesOf({ host, account }, callers)).toArray();
}

/** Adds the points of `entry` to what `spent` holds of its account's caller. */
function count(spent: Map<string, Map<string, number>>, entry: LedgerEntry): void {
  const callers = spent.get(entry.account) ?? new Map<string, number>();
  const caller = JSON.stringify([callerScript(entry.caller), entry.query ?? "-"]);
  spent.set(entry.account, callers.set(caller, (callers.get(caller) ?? 0) + points(entry)));
}

function samplesOf(labels: PointLabels, callers: ReadonlyMap<string, number>): Sample[] {
  const sorted = callers.entries().toArray().toSorted(([, a], [, b]) => b - a);
  const rest = sorted.slice(MOST_CALLERS).reduce((sum, [, value]) => sum + value, 0);
  const shown: [string, number][] = [...sorted.slice(0, MOST_CALLERS), ...(rest > 0 ? [[JSON.stringify(["other", "-"]), rest] as [string, number]] : [])];
  return shown.map(([name, value]) => {
    const [caller, query] = JSON.parse(name) as [string, string];
    return { labels: { __name__: "atomaut_github_points_last_hour", ...labels, caller, query }, value };
  });
}
