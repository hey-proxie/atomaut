/** The report's figures: the turns grouped and totalled, written as markdown tables, and the cache read rate. */
import type { Turn, TurnTotals } from "../token-audit.types.ts";
import type { TurnKey } from "./spend-tables.types.ts";

export function breakdownLines(kept: Turn[]): string[] {
  return ["## By day", "", table(summarise(kept, (t) => t.day), "day"), "",
    "## By model", "", table(summarise(kept, (t) => t.model), "model"), "",
    "## By session", "", table(summarise(kept, (t) => t.session), "session"), ""];
}

export function cacheRateLine(kept: Turn[]): string {
  const totalIn = kept.reduce((n, t) => n + t.fresh + t.cacheRead, 0);
  const cached = kept.reduce((n, t) => n + t.cacheRead, 0);
  return `Cache read rate: **${totalIn === 0 ? "n/a" : `${Math.round((cached / totalIn) * 100)}%`}** `
    + `of input tokens (${human(cached)} of ${human(totalIn)}). A low rate here means the tick's cadence `
    + "is not keeping prefixes warm, which is the property the whole design rests on.";
}

/**
 * `12345` -> `12.3k`. Exact under 1,000, because a turn count of 7 must not read as `0.0k`.
 * @param count the number to format
 */
export function human(count: number) {
  if (count < 1000) return String(count);
  if (count < 1_000_000) return `${(count / 1000).toFixed(1)}k`;
  return `${(count / 1_000_000).toFixed(2)}M`;
}

/**
 * One markdown table. `label` names the first column so the caller says what it grouped by.
 * @param rows the totals of each key
 * @param label the name of the first column
 */
export function table(rows: Map<string, TurnTotals>, label: string) {
  const lines = [`| ${label} | turns | fresh in | cache read | cache write | output | thinking |`,
    "|---|---:|---:|---:|---:|---:|---:|"];
  const sorted = [...rows].toSorted((a, b) => (b[1].fresh + b[1].output) - (a[1].fresh + a[1].output));
  for (const [key, row] of sorted) {
    lines.push(`| ${key} | ${row.turns} | ${human(row.fresh)} | ${human(row.cacheRead)} | `
      + `${human(row.cacheWrite)} | ${human(row.output)} | ${human(row.thinking)} |`);
  }
  return lines.join("\n");
}

/**
 * Turns grouped by a key, with the totals that matter.
 *
 * `turns` IS REPORTED ALONGSIDE THE TOKENS because it is the number #912 is actually about. The row that
 * started this measured 672 model turns a day answering a question a script answers in one API call; a
 * token total alone cannot tell a cheap tick from an expensive one it never had to make.
 *
 * @param turns the turns to group
 * @param by the key a turn is grouped under
 */
export function summarise(turns: Turn[], by: TurnKey) {
  const rows: Map<string, TurnTotals> = new Map();
  for (const turn of turns) addTurnTo(rows, by(turn), turn);
  return rows;
}

function addTurnTo(rows: Map<string, TurnTotals>, key: string, turn: Turn) {
  const row = rows.get(key)
    ?? { turns: 0, fresh: 0, cacheRead: 0, cacheWrite: 0, output: 0, thinking: 0 };
  row.turns += 1;
  row.fresh += turn.fresh;
  row.cacheRead += turn.cacheRead;
  row.cacheWrite += turn.cacheWrite;
  row.output += turn.output;
  row.thinking += turn.thinking;
  rows.set(key, row);
}
