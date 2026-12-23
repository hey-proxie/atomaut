// @ts-check
import type { LedgerEntry } from "./parse-ledger.ts";
import { DEFAULT_TOP, withCall } from "./top-callers.ts";
import { settle } from "./settle-points.ts";

/** What a graphql call is called when its line names no read: written by a `plugins/github/wrapper/gh` from before the name was kept, or a call whose body was not in its arguments. Never given a guess. */
export const UNNAMED_QUERY = "(query not named)";

/**
 * @param rows the rows `topQueries` gave, one per read
 * @param where the account and the window the table is about, all optional
 * @param where.account only the calls of this account
 * @param where.since the start of the window, in epoch ms
 * @param where.until the end of the window, in epoch ms
 */
export function renderByQuery(rows: ReturnType<typeof topQueries>, where: { account?: string; since?: number; until?: number; } = {}): string {
  const window = `${where.since === undefined || where.since === -Infinity ? "the start of the ledger" : new Date(where.since).toISOString()} .. ${where.until === undefined || where.until === Infinity ? "its end" : new Date(where.until).toISOString()}`;
  if (rows.length === 0) return `gh ledger by query: no graphql calls in ${window}${where.account ? `, account ${where.account}` : ""}\n`;
  const total = rows.reduce((sum, r) => sum + r.points, 0);
  const calls = rows.reduce((sum, r) => sum + r.calls, 0);
  const head = `gh ledger by query: ${calls} graphql calls, ${total} points in ${window}${where.account ? `, account ${where.account}` : ""}\n`;
  const table = rows.map((r) => `${String(r.points).padStart(7)} pts (${String(r.measured).padStart(6)} read)  ${String(r.calls).padStart(6)} calls  ${String(r.failed).padStart(4)} failed  ${r.query}`);
  return `${head}${table.join("\n")}\n`;
}

/**
 * (agent-org#1618) WHICH READ SPENT IT: the graphql calls grouped by the read they made (`LedgerEntry.query`), whoever the caller, ranked by points. `calls` and `points` are the
 * same figures `topCallers` gives (`settle`d, with the one-point floor for a call nobody read); a call whose line names no read is `UNNAMED_QUERY`, so a table that
 * does not add up to the pool says so in a row and not in a footnote. Only `api graphql` calls carry a name; `resource` defaults to graphql for that reason.
 * @param entries the ledger's entries, as the ledger wrote them
 * @param where the filters, all optional
 * @param where.account only the calls of this account
 * @param where.resource the resource to count, graphql by default
 * @param where.limit how many rows to return
 * @param where.since the start of the window, in epoch ms
 * @param where.until the end of the window, in epoch ms
 */
export function topQueries(entries: LedgerEntry[], { account, resource = "graphql", limit = DEFAULT_TOP, since = -Infinity, until = Infinity }: { account?: string; resource?: string; limit?: number; since?: number; until?: number; } = {}) {
  const byQuery: Map<string, QueryRow> = new Map();
  for (const entry of settle(entries)) {
    if (isAskedRead(entry, { account, resource, since, until })) countByQuery(byQuery, entry);
  }
  return [...byQuery.values()].sort((a, b) => b.points - a.points || b.calls - a.calls || a.query.localeCompare(b.query)).slice(0, limit);
}

type QueryRow = { query: string; calls: number; points: number; measured: number; failed: number; };

function isAskedRead(entry: LedgerEntry, { account, resource, since, until }: { account?: string; resource: string; since: number; until: number; }): boolean {
  const at = Date.parse(entry.time);
  if (at < since || at > until) return false;
  if (account !== undefined && entry.account !== account) return false;
  return entry.resource.replace(/\?$/, "") === resource && entry.command.startsWith("api graphql");
}

function countByQuery(byQuery: Map<string, QueryRow>, entry: LedgerEntry): void {
  const query = entry.query ?? UNNAMED_QUERY;
  byQuery.set(query, withCall(byQuery.get(query) ?? { query, calls: 0, points: 0, measured: 0, failed: 0 }, entry));
}
