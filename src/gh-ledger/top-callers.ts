// @ts-check
/**
 * WHICH CALLER SPENT THE POINTS. `gh api rate_limit` shows how much is left and is a broken gauge (#1967); it never says who spent it (#3448).
 */

import type { LedgerEntry } from "./parse-ledger.ts";
import { settle, points, readCost } from "./settle-points.ts";

export const DEFAULT_TOP = 15;

const SCRIPT_NAME = /([^/\s]+\.(?:mjs|cjs|js|ts|sh|py))\b/;
/** A unit's node is started with a preload (`--import file:///.../crash-exit.ts /.../work-gate.ts`, or `--import=./src/lib/crash-exit.ts src/work-tick.ts`): its argument is a module, never the unit, and was 2,756 of one ledger's 7,510 calls (#3590). */
const PRELOAD = /--import(?:=|\s+)\S+/g;
/** The shell Claude Code runs a Bash tool call in: `zsh -c source ~/.claude/shell-snapshots/snapshot-zsh-<ms>-<id>.sh ...`. */
const HARNESS_SHELL = /\/shell-snapshots\/snapshot-/;
/** What a session's shell is called: its snapshot file, `snapshot-zsh-<ms>-<id>.sh`, is one per session process and says nothing of what ran (#3590). */
export const SESSION_SHELL = "(a session's shell)";

/**
 * The report a person reads. Names the window it covers, because a ledger is bounded and a reading with no window is not one.
 * @param entries the ledger's calls, in the order it wrote them
 * @param where the account, resource and row limit the report is kept to
 * @param where.account the account whose calls are reported
 * @param where.resource the resource whose calls are reported
 * @param where.limit how many callers the report lists
 */
export function renderReport(entries: LedgerEntry[], where: { account?: string; resource?: string; limit?: number; } = {}) {
  const rows = topCallers(settle(entries), where);
  if (entries.length === 0) return "gh ledger: no calls recorded\n";
  const span = `${entries[0].time} .. ${entries[entries.length - 1].time}`;
  const head = `gh ledger: ${entries.length} calls, ${span}${where.account ? `, account ${where.account}` : ""}\n`;
  const table = rows.map((r) =>
    `${String(r.points).padStart(7)} pts (${String(r.measured).padStart(6)} read)  ${String(r.calls).padStart(6)} calls  ` +
    `${String(r.failed).padStart(4)} failed  ${r.caller}  [${r.command}]`);
  return `${head}${table.join("\n")}\n`;
}

/**
 * The callers ranked by points, within one account (and one resource, if named).
 * `measured` counts the points a response REPORTED, and `points` adds the one-point floor for every call that did not, so a
 * caller whose number is mostly floor can be told from one whose number was read.
 * @param entries the list of LedgerEntry
 * @param [where]
 * @param where.account the string
 * @param where.resource the string
 * @param where.limit the number
 */
export function topCallers(entries: LedgerEntry[], { account, resource, limit = DEFAULT_TOP }: { account?: string; resource?: string; limit?: number; } = {}) {
  const byKey: Map<string, CallerRow> = new Map();
  for (const entry of entries) {
    if (isAskedFor(entry, { account, resource })) countByCaller(byKey, entry);
  }
  return [...byKey.values()].sort((a, b) => b.points - a.points || b.calls - a.calls).slice(0, limit);
}

type CallerRow = { caller: string; command: string; calls: number; points: number; measured: number; failed: number; };

function isAskedFor(entry: LedgerEntry, { account, resource }: { account?: string; resource?: string; }): boolean {
  if (account !== undefined && entry.account !== account) return false;
  return resource === undefined || entry.resource.replace(/\?$/, "") === resource;
}

function countByCaller(byKey: Map<string, CallerRow>, entry: LedgerEntry): void {
  const caller = callerScript(entry.caller);
  const key = `${caller}\t${entry.command}`;
  byKey.set(key, withCall(byKey.get(key) ?? { caller, command: entry.command, calls: 0, points: 0, measured: 0, failed: 0 }, entry));
}

/**
 * The script a call came from, read off the calling process's command line (`node /x/src/work-gate.ts --json` ->
 * `work-gate.ts`), past any `--import` preload; a session's shell is `SESSION_SHELL`, and any other caller that is no script
 * (`herdr`) is named by its first word.
 * @param caller the calling process's command line, as the ledger recorded it
 */
export function callerScript(caller: string) {
  if (HARNESS_SHELL.test(caller)) return SESSION_SHELL;
  const unit = caller.replace(PRELOAD, "");
  return unit.match(SCRIPT_NAME)?.[1] ?? (unit.trim().split(/\s+/)[0] || "unknown");
}

/**
 * A row of `topCallers` or `topQueries` with one more ledger call counted into it. PURE.
 * @param row the row so far, for one caller and one command
 * @param e the ledger call to count
 */
export function withCall<Row extends { calls: number; points: number; measured: number; failed: number; }>(row: Row, e: LedgerEntry): Row {
  return { ...row, calls: row.calls + 1, points: row.points + points(e), measured: row.measured + readCost(e), failed: row.failed + (e.status === 0 ? 0 : 1) };
}
