/**
 * The window's verdicts and report: the `window too small` line written to the decision log, the route's outcome line, and the report that reads the log's routes and windows and joins what the trace store measured.
 */
import { readFileSync } from "node:fs";
import type { DecisionDependencies } from "../decisions/decision-provider.types.ts";
import { decisionLogPathFrom, recordOutcome } from "../decisions/decision-provider.ts";
import { stateEntryPath } from "../host/host-config.ts";
import type { TraceEvent } from "../trace/store/event-types.ts";
import { ID_PREFIX } from "./route-shapes.ts";
import type { DecisionLogLine, TraceFunctions, WindowFacts, WindowReading, WindowVerdict } from "./route-window-report.types.ts";

/** A row that compacts more than this many times in one session had a window too small for it. */
export const WINDOW_TOO_SMALL_COMPACTIONS = 2;
const WINDOW_TOO_SMALL = "window too small";
const ROUTE_LINE = /^route (\S+) window (\d+)k(?: \([^)]*\))? via \S+/;
const ROW_ID = /^row-(\d+)$/;


/**
 * Whether a row's compactions are a window too small. A row the store has no sessions for (`undefined`) is not one: absence is not a reading.
 * @param facts what the trace store measured of the row
 */
export const isWindowTooSmall = (facts: WindowFacts | undefined): boolean => facts !== undefined && facts.compactions > WINDOW_TOO_SMALL_COMPACTIONS;

/**
 * The `node src/routes/engineer-route.ts` report: one line per route and window. The compactions, cost and pull request are measured in the trace store and joined here at read time, not
 * copied into a second log that could then disagree. The trace store is imported here, not at the top, so the work tick that imports this module does not load it for a report it never
 * prints. Run `node src/routes/engineer-route.ts [--log <decisions>] [--store <events.ndjson>] [--record]` to print it.
 * @param argv the command-line arguments after the script
 */
export async function windowReportMain(argv: readonly string[]): Promise<void> {
  const flag = (name: string): string | undefined => argv[argv.indexOf(name) + 1];
  const logPath = (argv.includes("--log") ? flag("--log") : undefined) ?? decisionLogPathFrom(stateEntryPath("wake-ledger"));
  const [{ eventsForRow, readStore, repriceEvents }, { defaultStore }, { measuresOf }] = await Promise.all([import("../trace/store.ts"), import("../trace/otel-receiver-program.ts"), import("../trace/reports/haiku-tier-report-program.ts")]);
  const lines = readFileSync(logPath, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as unknown);
  const events = repriceEvents(readStore((argv.includes("--store") ? flag("--store") : undefined) ?? defaultStore()));
  const readings = windowReadings(lines);
  const facts = windowFactsOf(readings, events, { eventsForRow, measuresOf });
  process.stdout.write(`${windowReportLines(readings, facts).join("\n")}\n`);
  if (!argv.includes("--record")) return;
  recordTooSmallRows(readings, facts, logPath);
}

function windowFactsOf(readings: readonly WindowReading[], events: TraceEvent[], trace: TraceFunctions): Map<number, WindowFacts> {
  const facts = new Map<number, WindowFacts>();
  for (const { row } of readings) {
    const measured = measuredRow(row, events, trace);
    if (measured !== undefined) facts.set(row, measured);
  }
  return facts;
}

function measuredRow(row: number, events: TraceEvent[], trace: TraceFunctions): WindowFacts | undefined {
  if (trace.eventsForRow(events, { rows: [row], prs: [] }).length === 0) return undefined;
  const measured = trace.measuresOf({ number: row, haiku: false, closedAt: 0, pr: null }, events);
  return { compactions: measured.compactions, costUsd: measured.costUsd };
}

function recordTooSmallRows(readings: readonly WindowReading[], facts: ReadonlyMap<number, WindowFacts>, logPath: string): void {
  for (const reading of readings) {
    if (reading.tooSmall || !isWindowTooSmall(facts.get(reading.row))) continue;
    recordWindowTooSmall(reading.row, { window: `${reading.windowK}k`, compactions: facts.get(reading.row)?.compactions ?? 0 }, { logPath });
  }
}

/**
 * What came of a route, appended to the same log: `merged-first-pass` or `not-first-pass`, so the floor is tuned from results.
 * @param row the row's number
 * @param outcome the outcome line
 * @param dependencies the log path, clock and diagnostic
 */
export function recordRouteOutcome(row: number, outcome: string, dependencies: Pick<DecisionDependencies, "logPath" | "now" | "diagnostic">): void {
  recordOutcome("model-routing", `${ID_PREFIX}${row}`, { outcome, deps: dependencies });
}

/**
 * The verdict on a row, appended once to the decision log: `window too small` with what it measured.
 * @param row the row's number
 * @param verdict the window it was at, and the compactions the trace store measured
 * @param verdict.window the window, as `18k`
 * @param verdict.compactions the compactions it took
 * @param dependencies the log path, clock and diagnostic
 */
export function recordWindowTooSmall(row: number, { window, compactions }: WindowVerdict, dependencies: Pick<DecisionDependencies, "logPath" | "now" | "diagnostic">): void {
  recordOutcome("model-routing", `${ID_PREFIX}${row}`, { outcome: `${WINDOW_TOO_SMALL}: ${compactions} compactions at ${window}`, deps: dependencies });
}

/**
 * One line per route and window: the rows, their compactions (total and the most one took), the cost, the outcomes the log holds, and how many were too small.
 * @param readings one reading per row, from the decision log
 * @param facts what the trace store measured, by row
 */
export function windowReportLines(readings: readonly WindowReading[], facts: ReadonlyMap<number, WindowFacts>): string[] {
  const groups = new Map<string, WindowReading[]>();
  for (const reading of readings) groups.set(`${reading.route} window ${reading.windowK}k`, [...(groups.get(`${reading.route} window ${reading.windowK}k`) ?? []), reading]);
  return [...groups].toSorted(([a], [b]) => a.localeCompare(b)).map(([label, rows]) => {
    const measured = rows.map((r) => facts.get(r.row)).filter((f): f is WindowFacts => f !== undefined);
    const compactions = measured.map((f) => f.compactions);
    return `${label}: ${rows.length} rows (${measured.length} in the store), compactions ${compactions.reduce((a, b) => a + b, 0)} (most in one row ${Math.max(0, ...compactions)}), `
      + `cost $${measured.reduce((a, f) => a + f.costUsd, 0).toFixed(2)}, too small ${rows.filter((r) => r.tooSmall || isWindowTooSmall(facts.get(r.row))).length}, `
      + `outcomes ${outcomeTallies(rows)}`;
  });
}

/**
 * The outcomes of a window's rows, each named with how many rows it has.
 * @param rows the rows of one window
 */
function outcomeTallies(rows: readonly WindowReading[]): string {
  const outcomes = new Map<string, number>();
  for (const row of rows) {
    const name = row.outcome ?? "no outcome recorded";
    outcomes.set(name, (outcomes.get(name) ?? 0) + 1);
  }
  return outcomes.entries().map(([name, n]) => `${name} ${n}`).toArray().join(", ");
}

/**
 * ONE READING PER ROW from the decision log's lines: the LAST route line (a row routed twice took the later), the last outcome that is neither a route nor a verdict, and whether the verdict is there.
 * @param lines the decision log's lines, as values
 */
export function windowReadings(lines: readonly unknown[]): WindowReading[] {
  const byRow = new Map<number, WindowReading>();
  for (const line of lines as DecisionLogLine[]) readRowLine(byRow, line);
  return byRow.values().filter((reading) => reading.route !== "").toArray();
}

function readRowLine(byRow: Map<number, WindowReading>, line: DecisionLogLine): void {
  if (line?.use !== "model-routing" || typeof line.id !== "string" || typeof line.outcome !== "string") return;
  const row = Number(ROW_ID.exec(line.id)?.[1]);
  if (!Number.isSafeInteger(row)) return;
  const route = ROUTE_LINE.exec(line.outcome);
  const had = byRow.get(row) ?? { row, route: "", windowK: 0, outcome: null, tooSmall: false };
  if (route !== null) byRow.set(row, { ...had, route: route[1], windowK: Number(route[2]) });
  else if (line.outcome.startsWith(WINDOW_TOO_SMALL)) byRow.set(row, { ...had, tooSmall: true });
  else byRow.set(row, { ...had, outcome: line.outcome });
}
