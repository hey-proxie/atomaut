// @ts-check
import type { LedgerEntry, LedgerScope } from "./index.types.ts";
import type { CallerReading, CallerTotal, HourCallers, HourRow, HourTotal, PerHourCallersOptions } from "./hourly-callers.types.ts";
import { readCost, points, settle } from "./settle-points.ts";
import { callerScript, DEFAULT_TOP } from "./top-callers.ts";

const HOUR_CHARS = "2026-10-08T13".length;

/**
 * The ledger keeps only its newest half once it passes 2 MiB, so the lines a trim is about to drop are first written to this rollup.
 *
 * @param ledgerPath the path of the ledger file
 */
export const rollupPathOf = (ledgerPath: string) => `${ledgerPath}.hourly`;

/**
 * A six-field line was written before the caller was kept: it is read as it always was and its calls have no caller to name.
 *
 * @param text the rollup file's contents, one tab-separated row per line
 * @returns a line that is not six to eight fields with numbers is skipped, as a half ledger line is
 */
export function parseRollup(text: string): HourRow[] {
  const rows: HourRow[] = [];
  for (const line of text.split("\n")) {
    const row = rollupRowOfLine(line);
    if (row !== null) rows.push(row);
  }
  return rows;
}

function rollupRowOfLine(line: string): HourRow | null {
  const fields = line.split("\t");
  const [calls, read, floor, moved] = [Number(fields[3]), Number(fields[4]), Number(fields[5]), fields.length === 8 ? Number(fields[7]) : 0];
  const isHourRow = fields.length >= 6 && fields.length <= 8 && /^\d{4}-\d\d-\d\dT\d\d$/.test(fields[0]) && [calls, read, floor, moved].every(Number.isFinite);
  if (!isHourRow) return null;
  return { hour: fields[0], account: fields[1], resource: fields[2], calls, read, floor, ...(fields[6] ? { caller: fields[6] } : {}), ...(moved > 0 ? { moved } : {}) };
}

/**
 * @param entry the ledger's line for one call
 * @returns the call as the row it adds to its hour
 */
const hourRowOf = (entry: LedgerEntry): HourRow => ({ hour: entry.time.slice(0, HOUR_CHARS), account: entry.account, resource: entry.resource.replace(/\?$/, ""), calls: 1, read: readCost(entry), floor: points(entry), caller: callerScript(entry.caller), ...(entry.moved ? { moved: entry.moved } : {}) });

/**
 * The rollup's rows and the ledger's lines, as the one kind of row they are, for one account's one resource if named. The two are added, and they never overlap, because a line is dropped from the ledger in the same step that puts it in the rollup.
 *
 * @param entries the ledger's lines
 * @param rollup the rollup's rows
 * @param where which account and resource to keep, each only when given
 * @param where.account the account to keep, or every account when omitted
 * @param where.resource the resource to keep, or every resource when omitted
 */
const hourRows = (entries: LedgerEntry[], rollup: HourRow[], { account, resource }: LedgerScope): HourRow[] =>
  [...rollup, ...settle(entries).map(hourRowOf)].filter((r) => (account === undefined || r.account === account) && (resource === undefined || r.resource === resource));

/** What the calls of an hour that no caller is recorded for are called: a rollup row from before the caller was kept, which is never given a guess. */
export const NO_CALLER = "(caller not recorded)";

/**
 * Per UTC hour, the `limit` callers with the most floor points, from the same two files `perHour` adds. A row with no caller is `NO_CALLER` and is never folded into a script it may not belong to.
 * @param entries the ledger's lines
 * @param rollup the rollup's rows
 * @param where which account and resource to keep, each only when given
 * @param where.account the account to keep, or every account when omitted
 * @param where.resource the resource to keep, or every resource when omitted
 * @param where.limit how many callers to keep for each hour
 * @returns oldest hour first
 */
export function perHourCallers(entries: LedgerEntry[], rollup: HourRow[], { account, resource, limit = DEFAULT_TOP }: PerHourCallersOptions = {}): HourCallers[] {
  const byKey = callerTotalsByKey(entries, rollup, { account, resource });
  const byHour: Map<string, CallerReading[]> = new Map();
  for (const { hour, ...reading } of byKey.values()) byHour.set(hour, [...(byHour.get(hour) ?? []), reading]);
  return [...byHour].toSorted(([a], [b]) => a.localeCompare(b))
    .map(([hour, callers]) => ({ hour, callers: callers.toSorted((a, b) => b.floor - a.floor || b.calls - a.calls || a.caller.localeCompare(b.caller)).slice(0, limit) }));
}

function callerTotalsByKey(entries: LedgerEntry[], rollup: HourRow[], where: LedgerScope): Map<string, CallerTotal> {
  const byKey: Map<string, CallerTotal> = new Map();
  for (const hourRow of hourRows(entries, rollup, where)) addCallerRow(byKey, hourRow);
  return byKey;
}

function addCallerRow(byKey: Map<string, CallerTotal>, hourRow: HourRow): void {
  const caller = hourRow.caller ?? NO_CALLER;
  const row = byKey.get(`${hourRow.hour}\t${caller}`) ?? { hour: hourRow.hour, caller, calls: 0, read: 0, floor: 0 };
  row.calls += hourRow.calls;
  row.read += hourRow.read;
  row.floor += hourRow.floor;
  byKey.set(`${hourRow.hour}\t${caller}`, row);
}

/**
 * @param hours the hours to print, oldest first, as `perHour` returns them
 * @param callers when given (`--top`), each hour's line is followed by its top callers
 * @returns one line per hour; a ledger and a rollup with nothing for the account say so, never print an empty reading
 */
export function renderPerHour(hours: ReturnType<typeof perHour>, callers?: HourCallers[]): string {
  if (hours.length === 0) return "gh ledger: no calls recorded for that account and resource\n";
  const lines = hours.flatMap((hourRow) => [
    `${hourRow.hour}Z  ${String(hourRow.calls).padStart(6)} calls  ${String(hourRow.read).padStart(6)} points read  ${String(hourRow.floor).padStart(6)} floor points`
      + (hourRow.moved === undefined ? "" : `  ${String(hourRow.moved).padStart(6)} moved by the pool's counter`),
    ...(callers?.find((c) => c.hour === hourRow.hour)?.callers ?? []).map((c) =>
      `    ${String(c.floor).padStart(6)} floor points (${String(c.read).padStart(6)} read)  ${String(c.calls).padStart(6)} calls  ${c.caller}`),
  ]);
  return `${lines.join("\n")}\n`;
}

/**
 * One reading per UTC hour for one account's one resource: the calls, the points the responses REPORTED (`read`) and the floor, which adds one point for every
 * graphql call that did not report (`points`). The ledger's lines and the rollup's rows are the same quantity in two forms, so they are added, never chosen between.
 * `moved` is what the pool's own counter moved over the hour, present only for an hour a counter reading closed a movement in: a floor is not called a measurement.
 * @param entries the ledger's lines
 * @param rollup the rollup's rows
 * @param where which account and resource to keep, each only when given
 * @param where.account the account to keep, or every account when omitted
 * @param where.resource the resource to keep, or every resource when omitted
 * @returns oldest hour first
 */
export function perHour(entries: LedgerEntry[], rollup: HourRow[], { account, resource }: LedgerScope = {}): HourTotal[] {
  const byHour: Map<string, HourTotal> = new Map();
  const rows = hourRows(entries, rollup, { account, resource });
  for (const hourRow of rows) addHourRow(byHour, hourRow);
  return byHour.values().toArray().toSorted((a, b) => a.hour.localeCompare(b.hour));
}

function addHourRow(byHour: Map<string, HourTotal>, hourRow: HourRow): void {
  const row = byHour.get(hourRow.hour) ?? { hour: hourRow.hour, calls: 0, read: 0, floor: 0 };
  row.calls += hourRow.calls;
  row.read += hourRow.read;
  row.floor += hourRow.floor;
  if (hourRow.moved !== undefined) row.moved = (row.moved ?? 0) + hourRow.moved;
  byHour.set(hourRow.hour, row);
}
