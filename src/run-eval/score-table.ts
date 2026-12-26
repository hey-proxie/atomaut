/**
 * What a ticket scored, and the table and the totals a run prints from its results.
 */
import { COLUMNS, layOut } from "./table.ts";
import type { Stopped } from "./store.types.ts";
import type { ReportFields, TicketResult } from "./score-table.types.ts";

/**
 * The line that says a run stopped at the token cap, how far it got and which tickets it never started. PURE.
 * @param stopped where the run stopped
 */
export const stoppedLine = (stopped: Stopped): string => {
  const { ran, of, tokens, cap, notStarted } = stopped;
  return `stopped by the token cap: ${ran} of ${of} tickets ran, ${tokens} tokens spent of a cap of ${cap} (tickets.evalTokenCap); not started: ${notStarted.join(", ")}`;
};

/**
 * The table, a row per ticket and a total, then each ticket's notes and folder, and, for a run the token cap stopped, how far it got. PURE.
 * @param results the tickets' results
 * @param fields the model, the effort, the set, the key and where the run stopped
 */
export function report(results: readonly TicketResult[], fields: ReportFields): string {
  const { model, effort, set, key = null, stopped = null } = fields;
  const table = layOut([[...COLUMNS], ...results.map(cells), totals(results)]);
  const notes = results.flatMap(({ entry, notes: said, dir: directory }) => [`${entry.ticket}: ${directory}`, ...said.map((note) => `  ${note}`)]);
  const keyWords = key === null ? "" : `, ${key.name} ${key.on ? "on" : "off"}`;
  return [`worker eval of ${set} (${model}, effort ${effort}${keyWords})`, ...table, ...(stopped === null ? [] : ["", stoppedLine(stopped)]), "", ...notes].join("\n") + "\n";
}

/**
 * One score as the table prints it; `?` is unknown. PURE.
 * @param result the ticket's result
 */
function cells(result: TicketResult): string[] {
  const { entry, scores } = result;
  // eslint-disable-next-line unicorn/prefer-default-parameters -- a verdict is null when unknown, which a destructuring default does not replace
  const { tests, verdict, similarity: close, outside, tokens, wallMs } = scores;
  return [entry.ticket, tests === null ? "?" : (tests ? "pass" : "fail"), verdict ?? "?", close === null ? "?" : close.toFixed(2), String(outside.length), tokens === null ? "?" : String(tokens), `${Math.round(wallMs / 1000)}s`];
}

/**
 * The totals row: passes and convinced verdicts of all, mean similarity of the known, files outside, tokens of the known (with how many are unknown) and wall time. PURE.
 * @param results the tickets' results
 */
function totals(results: readonly TicketResult[]): string[] {
  const all = results.map(({ scores }) => scores);
  const known = all.map(({ similarity: close }) => close).filter((close) => close !== null);
  const tokens = all.map(({ tokens: used }) => used).filter((used) => used !== null);
  const unknownTokens = all.length - tokens.length;
  return ["total", `${all.filter(({ tests }) => tests === true).length}/${all.length}`, `${all.filter(({ verdict }) => verdict === "convinced").length}/${all.length} convinced`,
    known.length === 0 ? "?" : (known.reduce((a, b) => a + b, 0) / known.length).toFixed(2), String(all.reduce((n, { outside }) => n + outside.length, 0)),
    `${tokens.reduce((a, b) => a + b, 0)}${unknownTokens > 0 ? ` (+${unknownTokens} unknown)` : ""}`, `${Math.round(all.reduce((n, { wallMs }) => n + wallMs, 0) / 1000)}s`];
}

