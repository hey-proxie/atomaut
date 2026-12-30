/**
 * The gh calls of a report as text: the calls of the row, the calls of no row, what is held, and what the ingest read.
 */

import type { GhCallsReport } from "../gh-calls.types.ts";
import { summarize } from "./call-totals.ts";
import type { CallTotals } from "./call-totals.types.ts";
import type { GhCallLinesInput } from "./report-lines.types.ts";

const TOP_UNKEYED = 5;

const summaryText = (s: ReturnType<typeof summarize>) => `${s.calls} calls: ${s.graphql} on the GraphQL pool = ${s.points} points (${s.read} read from responses, ${s.floorCalls} calls FLOOR at 1 point each because the response carried no cost; `
  + `${s.inferredPool} of the pool assignments only inferred, \`graphql?\`), ${s.core} on core, ${s.other} other`;

/**
 * The `gh` call half of a report: the calls keyed to this row and the points they spent, then every call the store holds that is keyed to NO row, listed apart and never dropped, then from when the store
 * holds calls. `held` is the totals of every call of the store; `events` are the row's.
 */
export function ghCallLines({ events, held }: GhCallLinesInput): string[] {
  const rowCalls = events.filter((event) => event.kind === "gh_call");
  const out = [`GH CALLS keyed to this row (by the session id on the line; a LOWER BOUND, because a call with no id, from a unit or from before the wrapper wrote one, is keyed to no row): ${rowCalls.length === 0 ? "none" : summaryText(summarize(rowCalls))}`];
  if (!held) return out;
  out.push(...unkeyedLines(held),
    "GH CALLS HELD, per account (the earliest call the store holds; a ledger keeps 2 MiB, the newest half past it, so a call older than that is GONE):", ...heldFromLines(held.accountsSince));
  return out;
}

function unkeyedLines({ all, script, noTurn, unkeyed, callers }: CallTotals): string[] {
  const lines = [`GH CALLS KEYED TO NO ROW, listed apart (${all - unkeyed.calls} of the store's ${all} are keyed): ${unkeyed.calls === 0 ? "none" : summaryText(unkeyed)}`,
    `  because: ${script} carry no session id (a unit or script, or written before the wrapper named its session); ${noTurn} name a session the store holds no later turn of yet`];
  if (unkeyed.calls > 0) lines.push("  the callers spending most of them, by account and script:", ...topCallers(callers));
  return lines;
}

/** The calls of no row of each of the `callers` (an account and script), ranked by points then calls: who burns the pool. */
function topCallers(callers: CallTotals["callers"]) {
  return [...callers].map(([caller, summary]) => ({ caller, ...summary })).toSorted((a, b) => b.points - a.points || b.calls - a.calls).slice(0, TOP_UNKEYED)
    .map((top) => `    ${String(top.points).padStart(7)} pts ${String(top.calls).padStart(6)} calls  ${top.caller}`);
}

/**
 * An instant as ISO text, to the minute, without its seconds.
 * @param ms the instant, in milliseconds
 */
const iso = (ms: number) => new Date(ms).toISOString().slice(0, "YYYY-MM-DDTHH:MM".length);

/**
 * The earliest call per account the store holds: a ledger is bounded, so a call older than its trim is gone and an absence before it is not "nothing was called".
 * @param accountsSince the time of each account's earliest call
 */
function heldFromLines(accountsSince: CallTotals["accountsSince"]) {
  return [...accountsSince].toSorted(([, a], [, b]) => a - b).map(([account, at]) => `  ${account.padEnd(22)} held from ${iso(at)}Z`);
}

/**
 * The ledger half of the ingest footer.
 * @param report the ledger counts of one ingest
 */
export function ghIngestLines(report: GhCallsReport) {
  const lines = [`gh ledgers: ${report.read} read (${report.bytes} bytes parsed; ${report.unchanged} unchanged since the last run), ${report.calls} calls, ${report.skippedLines} lines skipped as no call, `
    + `${report.heldBack} lines of the last 2 s held back to the next run, ${report.added} new to the store, ${report.rekeyed} re-keyed or corrected`];
  for (const file of report.absent) lines.push(`  no ledger at ${file}: that account has made no call through the wrapper`);
  for (const file of report.failed) lines.push(`  failed: ${file}`);
  for (const reason of report.reread) lines.push(`  read again from byte 0: ${reason}`);
  return lines;
}
