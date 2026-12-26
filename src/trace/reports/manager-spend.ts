// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- a pure function over the store's events; nothing here calls `gh` or a model.
import { CLIENT_CACHE_READ_RATE, costBy, readStore } from "../store.ts";
import type { TraceEvent } from "../store.ts";
import type { CauseTally, CausesInput, DaySpan, ManagerSpendReading, ReadingOptions, SpendRow, SpendRowsInput, Wake } from "./manager-spend.types.ts";
import { defaultStore } from "../otel-receiver.ts";
import { MANAGERS } from "../triage/triage-sample.ts";

/** The target a day's manager spend is steered to, in dollars (the chairman on a11ign/a11ign#4505). */
export const TARGET_BAND = { low: 60, high: 80 };
/** What the managers cost a day before the redesign, in dollars (the same issue). */
export const BASELINE_USD = 109;

const DAY_MS = 24 * 60 * 60 * 1000;
const USD_DECIMALS = 2;
const MANAGER_SPEND_WORD = "manager-spend";

const emptyRow = (session: string): SpendRow => ({ session, turns: 0, unpriced: 0, usd: 0, usdAtClientRate: 0, wakes: 0, wrote: 0, noOp: 0, escalated: 0, outcomeUnknown: 0, servedByRun: 0, lackingServedBy: 0 });

const round = (value: number) => Math.round(value * 10 ** USD_DECIMALS) / 10 ** USD_DECIMALS;
const usd = (value: number) => `$${value.toFixed(USD_DECIMALS)}`;
// eslint-disable-next-line unicorn/prefer-default-parameters -- null is a real cause here, and a default parameter would only take undefined
const causeName = (cause: string | null) => cause ?? "(no cause)";

export const isManagerSpend = (argv: string[]) => argv.find((word) => word !== "--") === MANAGER_SPEND_WORD;

const USAGE = "usage: trace manager-spend --day <YYYY-MM-DD> [--sessions a,b,c] [--store <path>]";

export function mainManagerSpend(argv: string[]) {
  const { day, sessions, store } = parseManagerSpendArguments(argv);
  const reading = managerSpendReading(readStore(store), { day, sessions });
  console.log(renderReading(reading));
}

export function parseManagerSpendArguments(argv: string[]) {
  const [, ...given] = argv.filter((word) => word !== "--");
  const flags: Record<string, string> = {};
  for (let index = 0; index < given.length; index += 2) {
    const [name, value] = flagAt(given, index);
    flags[name] = value;
  }
  if (flags.day === undefined) throw new Error(`--day is required: ${USAGE}`);
  parseDay(flags.day);
  return { day: flags.day, sessions: flags.sessions === undefined ? MANAGERS : flags.sessions.split(",").filter((name) => name.length > 0), store: flags.store ?? defaultStore() };
}

function flagAt(given: string[], index: number): [string, string] {
  const name = given[index];
  if (!["--day", "--sessions", "--store"].includes(name) || given[index + 1] === undefined) throw new Error(`unknown argument ${given.slice(index).join(" ")}: ${USAGE}`);
  return [name.slice(2), given[index + 1]];
}

export function parseDay(day: string): DaySpan {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T00:00:00Z`) : NaN;
  if (Number.isNaN(from) || new Date(from).toISOString().slice(0, "YYYY-MM-DD".length) !== day) throw new Error(`--day must be a real UTC date, YYYY-MM-DD (got ${day})`);
  return { from, to: from + DAY_MS };
}

/**
 * The markdown table posted on the record issue. An empty day says so in words: a table of zeros alone could be a table that failed to load.
 * @param reading the day's spend reading, as managerSpendReading returns it
 */
export function renderReading(reading: ManagerSpendReading): string {
  return [...readingHeadLines(reading), ...readingTailLines(reading)].join("\n");
}

function readingHeadLines(reading: ManagerSpendReading): string[] {
  const { total } = reading;
  return [
    `### Manager spend, ${reading.day} (UTC)`,
    "",
    ...(total.wakes === 0 ? [`**0 manager wakes** by ${reading.sessions.join(", ")} on ${reading.day}${total.turns === 0 ? ", and no turns" : ""}: the store holds none for the day.`, ""] : []),
    ...spendTableOf(reading),
    "",
  ];
}

const spendCells = (row: SpendRow) => [row.session, row.turns, row.unpriced, usd(row.usd), usd(row.usdAtClientRate), row.wakes, row.wrote, row.noOp, row.escalated, row.outcomeUnknown, row.servedByRun, row.lackingServedBy];

function spendTableOf(reading: ManagerSpendReading): string[] {
  const head = ["session", "turns", "unpriced", "usd (PRICES)", `usd (cache reads at $${CLIENT_CACHE_READ_RATE.toFixed(2)}/M)`, "wakes", "wrote", "no-op", "escalated", "outcome unknown", "served by run", "servedBy absent"];
  return markdownTable(head, [...reading.rows, reading.total].map(spendCells));
}

function readingTailLines(reading: ManagerSpendReading): string[] {
  const { total, band, baseline } = reading;
  const band$ = `$${band.low} to $${band.high}`;
  const where = total.usd > band.high ? "above" : (total.usd < band.low ? "below" : "inside");
  return [
    `Total at the primary price: ${usd(total.usd)} (${where} the target band of ${band$} a day; baseline ${usd(baseline)}, difference ${usd(round(total.usd - baseline))}).`,
    `Wakes served by a run: ${total.servedByRun} of ${total.wakes}. ${total.lackingServedBy} wake${total.lackingServedBy === 1 ? "" : "s"} carried no \`servedBy\`: they are counted in neither \`served by run\` nor as seat.`,
    "",
    ...causeLinesOf(reading),
    "Read through `readStore` (one event per id), repriced from PRICES at the call; the stored `costUsd` is not summed. `unpriced` turns add no dollars, which is not free. `outcome unknown` is a wake whose outcome is `null` or not yet derived, never `no-op`.",
  ];
}

function causeLinesOf(reading: ManagerSpendReading): string[] {
  if (reading.causes.length === 0) return [];
  const causeTable = markdownTable(["cause", "wakes", "served by run", "share of wakes"], reading.causes.map((row) => [causeName(row.cause), row.wakes, row.servedByRun, `${(row.share * 100).toFixed(1)}%`]));
  return [`Wakes by cause, largest first (the rows add up to the ${reading.total.wakes} wakes):`, "", ...causeTable, ""];
}

/**
 * A markdown table: the head, a separator with the first column left and the rest right, then the body.
 * @param head the column titles
 * @param body the rows, each an array of cells in column order
 */
function markdownTable(head: string[], body: (string | number)[][]): string[] {
  const table = [head, ...body].map((cells) => `| ${cells.join(" | ")} |`);
  table.splice(1, 0, `|${head.map((_, column) => (column === 0 ? " --- " : " ---: ")).join("|")}|`);
  return table;
}

/**
 * The reading for one UTC day: the turns and wakes of `sessions` with `from <= at < to`, each id once. Spend is `costBy`'s (priced from PRICES, never the stored `costUsd`).
 * The raw ndjson is not summable because it keeps superseded copies of an id, so events are de-duplicated by id here for any caller.
 * Every session asked for has a row, zeros included, so a silent seat is shown as silent.
 * @param events the store's events, in any order and possibly with superseded copies
 * @param options the day and the sessions to read
 * @param options.day the UTC day, as YYYY-MM-DD
 * @param options.sessions the sessions to include, all managers by default
 */
export function managerSpendReading(events: TraceEvent[], { day, sessions = MANAGERS }: ReadingOptions): ManagerSpendReading {
  const { from, to } = parseDay(day);
  const once = new Map(events.map((event) => [event.id, event])).values().toArray();
  const inDay = once.filter((event) => sessions.includes(event.session) && event.at >= from && event.at < to);
  const rows = spendRowsOf({ inDay, sessions });
  const total = totalRowOf(rows.values());
  const causes = causesOf({ inDay, total });
  return { day, from, to, sessions, rows: rows.values().toArray(), total, causes, band: TARGET_BAND, baseline: BASELINE_USD };
}

function spendRowsOf({ inDay, sessions }: SpendRowsInput): Map<string, SpendRow> {
  const spent = costBy(inDay, "session");
  const rows = new Map<string, SpendRow>(sessions.map((session) => [session, emptyRow(session)]));
  for (const row of spent.rows) Object.assign(rows.get(row.key) as SpendRow, { turns: row.turns, unpriced: row.unpriced, usd: row.usd, usdAtClientRate: row.usdAtClientRate });
  for (const event of inDay) {
    if (event.kind !== "wake") continue;
    rows.set(event.session, withWake(rows.get(event.session) as SpendRow, event));
  }
  return rows;
}

function totalRowOf(rows: Iterable<SpendRow>): SpendRow {
  const total = emptyRow("total");
  for (const row of rows) {
    const keys = (Object.keys(total) as (keyof SpendRow)[]).filter((key) => key !== "session");
    for (const key of keys) total[key] = (total[key] as number) + (row[key] as number) as never;
  }
  total.usd = round(total.usd);
  total.usdAtClientRate = round(total.usdAtClientRate);
  return total;
}

function causesOf({ inDay, total }: CausesInput) {
  const byCause = new Map<string | null, CauseTally>();
  for (const event of inDay) {
    if (event.kind !== "wake") continue;
    countCause(byCause, event);
  }
  return [...byCause].map(([cause, group]) => ({ cause, ...group, share: total.wakes === 0 ? 0 : group.wakes / total.wakes }))
    .toSorted((a, b) => b.wakes - a.wakes || causeName(a.cause).localeCompare(causeName(b.cause)));
}

function withWake(row: SpendRow, wake: Wake): SpendRow {
  const counted = { ...row, wakes: row.wakes + 1 };
  if (wake.outcome === "wrote") counted.wrote += 1;
  else if (wake.outcome === "no-op") counted.noOp += 1;
  else if (wake.outcome === "escalated") counted.escalated += 1;
  else counted.outcomeUnknown += 1;
  if (wake.servedBy === "run") counted.servedByRun += 1;
  else if (wake.servedBy === undefined || wake.servedBy === null) counted.lackingServedBy += 1;
  return counted;
}

function countCause(byCause: Map<string | null, CauseTally>, wake: Wake) {
  const group = byCause.get(wake.cause) ?? { wakes: 0, servedByRun: 0 };
  group.wakes += 1;
  if (wake.servedBy === "run") group.servedByRun += 1;
  byCause.set(wake.cause, group);
}
