/**
 * The tables the trace commands print: the duplicate ids, the cost by group, the wake outcome split, and the tick-health footer.
 */
import { CLIENT_CACHE_READ_RATE, DEFINITIONS, type Duplicates, type OutcomeRow, outcomeSplit } from "./store.ts";
import type { CostBy, CostRow } from "./store.types.ts";
import { TICK_COST_FILE, tickHealthLine, tickHealthOf } from "../ticks/work-tick-health.ts";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { MAX_DUPLICATES_SHOWN } from "./trace-arguments.ts";
import { COST_DECIMALS } from "./trace-row-report.ts";

/**
 * The line the ingest report and `trace duplicates` print: ids on more than one line, then the extra lines they hold.
 * @param found the duplicate ids of a store
 * @param found.ids the ids held on more than one line
 * @param found.extra the lines beyond the first of each id
 */
export const duplicatesLine = ({ ids, extra }: Duplicates) => `duplicate ids: ${ids.size} (${extra} extra lines)`;

const percent = (part: number, whole: number) => (whole === 0 ? "-" : `${((100 * part) / whole).toFixed(1)}%`);

const cell = (value: number | string, width: number) => String(value).padStart(width);

const PRIMARY_COLUMN = "usd (PRICES)";

const CLIENT_COLUMN = `usd (cache reads at $${CLIENT_CACHE_READ_RATE.toFixed(2)}/M)`;

/**
 * What `trace duplicates` prints: the line, then each id with the lines it is on, the most first.
 * @param found the duplicate ids of the store
 * @param store the path of the store
 */
export function duplicatesReport(found: Duplicates, store: string): string[] {
  const shown = [...found.ids].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MAX_DUPLICATES_SHOWN);
  return [duplicatesLine(found), `${found.lines} lines, ${found.distinct} distinct ids in ${store}`,
    ...shown.map(([id, lines]) => `  ${id}: ${lines} lines`),
    ...(found.ids.size > shown.length ? [`  ... and ${found.ids.size - shown.length} more`] : []),
    ...(found.ids.size > 0 ? ["`trace compact-store` leaves one line per id; every reader de-duplicates by id until then"] : [])];
}

/**
 * The table `trace cost` prints, its first line naming how the sum was read.
 * @param table the rows of the table and their total
 * @param table.rows one row per group
 * @param table.total the sum of every row
 * @param reading how the sum was read: the grouping, the window, the store and the event count
 * @param reading.by the grouping of the rows
 * @param reading.since the start of the window in milliseconds, or null for the whole store
 * @param reading.store the path of the store
 * @param reading.events the number of events read
 */
export function costReport({ rows, total }: { rows: CostRow[]; total: CostRow; }, { by, since, store, events }: { by: CostBy; since: number | null; store: string; events: number; }): string[] {
  return [`cost by ${by}: read through readStore, repriced from PRICES (the stored costUsd is not summed)`,
    `store: ${store}; ${events} events, one line per id; ${since === null ? "from the start of the store" : `since ${new Date(since).toISOString()}`}`,
    `"${PRIMARY_COLUMN}" is the primary reading, every turn priced at its model's cache-read rate in PRICES; "${CLIENT_COLUMN}" reprices the same turns with every cache-read token at $${CLIENT_CACHE_READ_RATE.toFixed(2)}/M, `
    + "which is how Claude Code's own cost display reads them, so the two differ by the cache-read tokens times the gap between $0.20 and the model's own rate",
    "unpriced: turns of a model with no price in PRICES, counted and not dollared (not free)",
    ...(by === "row" ? ["a turn on several rows is under each of them, so the rows are not to be added; the total counts it once"] : []),
    "", ...costTableLines({ by, rows, total })];
}

/**
 * The cost table's rows, aligned: the header, then one row per group and the total.
 * @param table the grouping, the rows and their total
 * @param table.by the grouping of the rows
 * @param table.rows one row per group
 * @param table.total the sum of every row
 */
function costTableLines({ by, rows, total }: { by: CostBy; rows: CostRow[]; total: CostRow; }): string[] {
  const usd = (value: number) => value.toFixed(COST_DECIMALS);
  const table = [[by, "turns", "unpriced", PRIMARY_COLUMN, CLIENT_COLUMN], ...[...rows, total].map((row) => [row.key, String(row.turns), String(row.unpriced), usd(row.usd), usd(row.usdAtClientRate)])];
  const widths = table[0].map((_, column) => Math.max(...table.map((cells) => cells[column].length)));
  const layout = (cells: string[]) => cells.map((cell, column) => (column === 0 ? cell.padEnd(widths[column]) : cell.padStart(widths[column]))).join("  ");
  return table.map(layout);
}

/**
 * agent-org#1208 (a11ign#928): THE TICK'S TWO HEALTH SIGNALS, tick wall p50/p95 and `tick-overran` wakes per day, read from the SAME cost file and ledger the standing row's table is drawn
 * from (`tickHealthOf`), so the weekly report and `org-health` print one measurement. A slow tick wakes nobody, so that case reads 0; a file that cannot be read is said, never a zero.
 * @param cache the directory the wake ledger and the cost file are in
 * @param now the time the health is read at
 * work-tick-health.ts is a leaf module: the tick's own record, read here for its two health signals.
 */
export function tickHealthFooter(cache: string, now: number): string[] {
  const read = (file: string): string | null => {
    try {
      return readFileSync(join(cache, file), "utf8");
    } catch {
      return null;
    }
  };
  const costText = read(TICK_COST_FILE);
  if (costText === null) return [`TICK HEALTH: not read: ${join(cache, TICK_COST_FILE)} could not be read`];
  return [`TICK HEALTH (last 24 h, the record's own cost file): ${tickHealthLine(tickHealthOf({ costText, ledgerText: read("wake-ledger"), now }))}`];
}

/**
 * The split as a reader prints it: one row per cause, then each outcome as its own line, `null` included, so an outcome nobody could tell is never folded into `no-op`.
 * @param report the split of the window's wakes
 * @param extra what is printed under the report
 * @param extra.footer the lines printed after the table
 */
export function renderOutcomeSplit(report: ReturnType<typeof outcomeSplit>, extra: { footer?: string[]; } = {}) {
  const { total, byCause, window } = report;
  return [
    "TRACE --WAKE-OUTCOMES (a reading at a moment: re-run it, do not quote it)", "",
    "DEFINITION", `- ${DEFINITIONS.find((definition) => definition.startsWith("WAKE OUTCOME"))}`, "",
    `window ${new Date(window.from).toISOString()} to ${new Date(window.to).toISOString()}: ${total.wakes} wakes`, "",
    `${"cause".padEnd(46)}${cell("wakes", 7)}${cell("wrote", 7)}${cell("no-op", 7)}${cell("escalated", 10)}${cell("null", 7)}`,
    ...byCause.map(outcomeLine), outcomeLine(total), "",
    ...outcomeShareLines(total),
    ...(extra.footer ?? []),
  ].join("\n");
}

/**
 * One row of the split: the cause, then its wakes and each outcome.
 * @param row the row of one cause, or of all of them
 */
function outcomeLine(row: OutcomeRow): string {
  return `${row.cause.padEnd(46)}${cell(row.wakes, 7)}${cell(row.wrote, 7)}${cell(row.noOp, 7)}${cell(row.escalated, 10)}${cell(row.null, 7)}`;
}

/**
 * The share of each outcome of the total wakes, the wakes not yet settled, and what `null` means.
 * @param total the total of the window's wakes
 */
function outcomeShareLines(total: OutcomeRow): string[] {
  return [
    ...(["wrote", "no-op", "escalated", "null"] as const).map((outcome) => {
      const count = total[outcome === "no-op" ? "noOp" : outcome];
      return `${outcome.padEnd(10)}${cell(count, 7)}  ${percent(count, total.wakes)}`;
    }),
    `${"  of which not yet settled".padEnd(10)}${cell(total.unsettled, 5)}  (a window still open, or a batch not yet written)`,
    "", "null counts a wake whose outcome the store could not tell and one not yet settled: it is never a `no-op`.",
  ];
}
