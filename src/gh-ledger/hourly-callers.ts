// @ts-check
/**
 * WHAT EACH HOUR SPENT, AND WHO: the ledger's lines added to the hourly rollup beside it.
 */

import type { LedgerEntry } from "./parse-ledger.ts";
import { readCost, points, settle } from "./settle-points.ts";
import { callerScript, DEFAULT_TOP } from "./top-callers.ts";

const HOUR_CHARS = "2026-10-08T13".length;

/**
 * (#4148) THE HOURLY ROLLUP BESIDE THE LEDGER. The ledger keeps its newest half past 2 MiB (70 minutes of the busy afternoon this was written in), so `plugins/github/wrapper/gh` counts what
 * a trim is about to drop into `<ledger>.hourly` first: TAB lines of hour (`2026-10-08T13`), account, resource, calls, points READ, floor points and, 7th, the caller SCRIPT
 * (a11ign/a11ign#4148 residual: without it a per-caller reading existed only for the 80 minutes the raw ledger holds) and, 8th, what the pool's counter moved (agent-org#1420, `HourRow.moved`). A six-field line is one written before the caller was
 * kept: it is read as it always was and its calls have no caller to name. A reading for an hour is the two files added, and they never overlap, because a line is dropped from
 * the ledger in the same step that puts it in the rollup.
 */
export const rollupPathOf = (ledgerPath: string) => `${ledgerPath}.hourly`;

/**
 * `caller` is the script that made the calls; it is absent on a row written before the rollup kept one, whose calls have no caller to name.
 * (agent-org#1420) `moved` is the 8th field: what the pool's own counter moved over the readings in this row, placed on a call or not, so an hour trimmed out of the ledger
 * is read as the counter saw it and not as its floor. It is absent on a row written before it was kept, and on one no counter reading closed a movement in.
 */
type HourRow = {hour: string, account: string, resource: string, calls: number, read: number, floor: number, caller?: string, moved?: number};

/** @param text @returns {HourRow[]} a line that is not six to eight fields with numbers is skipped, as a half ledger line is */
export function parseRollup(text: string): HourRow[] {
  const rows: HourRow[] = [];
  for (const line of text.split("\n")) {
    const fields = line.split("\t");
    const [calls, read, floor, moved] = [Number(fields[3]), Number(fields[4]), Number(fields[5]), fields.length === 8 ? Number(fields[7]) : 0];
    const isHourRow = fields.length >= 6 && fields.length <= 8 && /^\d{4}-\d\d-\d\dT\d\d$/.test(fields[0]) && [calls, read, floor, moved].every(Number.isFinite);
    if (isHourRow) {
      rows.push({ hour: fields[0], account: fields[1], resource: fields[2], calls, read, floor, ...(fields[6] ? { caller: fields[6] } : {}), ...(moved > 0 ? { moved } : {}) });
    }
  }
  return rows;
}

/** @param e @returns {HourRow} one call as the row it adds to its hour */
const hourRowOf = (e: LedgerEntry): HourRow => ({ hour: e.time.slice(0, HOUR_CHARS), account: e.account, resource: e.resource.replace(/\?$/, ""), calls: 1, read: readCost(e), floor: points(e), caller: callerScript(e.caller), ...(e.moved ? { moved: e.moved } : {}) });

/** The rollup's rows and the ledger's lines, as the one kind of row they are, for one account's one resource if named. */
const hourRows = (entries: LedgerEntry[], rollup: HourRow[], { account, resource }: { account?: string; resource?: string; }): HourRow[] =>
  [...rollup, ...settle(entries).map(hourRowOf)].filter((r) => (account === undefined || r.account === account) && (resource === undefined || r.resource === resource));

/** What the calls of an hour that no caller is recorded for are called: a rollup row from before the caller was kept, which is never given a guess. */
export const NO_CALLER = "(caller not recorded)";

type HourCallers = { hour: string; callers: { caller: string; calls: number; read: number; floor: number }[] };

/**
 * WHO SPENT EACH HOUR: per UTC hour, the `limit` callers with the most floor points, from the same two files `perHour` adds. A caller is the script (`callerScript`),
 * so the ledger's lines and the rollup's rows land in one bucket; a row with no caller is `NO_CALLER` and is never folded into a script it may not belong to.
 * @param entries the ledger's lines
 * @param rollup the rollup's rows
 * @param [where]
 * @param where.account the string
 * @param where.resource the string
 * @param where.limit WHO SPENT EACH HOUR: per UTC hour, the `limit` callers with the most floor points, from the same two files `perHour` adds.
 * @returns oldest hour first
 */
export function perHourCallers(entries: LedgerEntry[], rollup: HourRow[], { account, resource, limit = DEFAULT_TOP }: { account?: string; resource?: string; limit?: number; } = {}): HourCallers[] {
  const byKey: Map<string, { hour: string; caller: string; calls: number; read: number; floor: number }> = new Map();
  for (const hourRow of hourRows(entries, rollup, { account, resource })) {
    const caller = hourRow.caller ?? NO_CALLER;
    const row = byKey.get(`${hourRow.hour}\t${caller}`) ?? { hour: hourRow.hour, caller, calls: 0, read: 0, floor: 0 };
    row.calls += hourRow.calls;
    row.read += hourRow.read;
    row.floor += hourRow.floor;
    byKey.set(`${hourRow.hour}\t${caller}`, row);
  }
  const byHour: Map<string, HourCallers["callers"]> = new Map();
  for (const { hour, ...reading } of byKey.values()) byHour.set(hour, [...(byHour.get(hour) ?? []), reading]);
  return [...byHour].sort(([a], [b]) => a.localeCompare(b))
    .map(([hour, callers]) => ({ hour, callers: callers.sort((a, b) => b.floor - a.floor || b.calls - a.calls || a.caller.localeCompare(b.caller)).slice(0, limit) }));
}

/**
 * @param hours @param {HourCallers[]} [callers] when given (`--top`), each hour's line is followed by its top callers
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
 * @param entries the ledger's lines
 * @param rollup the rollup's rows
 * @param [where]
 * (agent-org#1420) `moved` is what the pool's own counter moved over the hour, present only for an hour a counter reading closed a movement in: a floor is not called a measurement.
 * @param where.account the string
 * @param where.resource the string
 * @returns oldest hour first
 */
export function perHour(entries: LedgerEntry[], rollup: HourRow[], { account, resource }: { account?: string; resource?: string; } = {}): { hour: string; calls: number; read: number; floor: number; moved?: number; }[] {
  const byHour: Map<string, { hour: string; calls: number; read: number; floor: number; moved?: number; }> = new Map();
  for (const hourRow of hourRows(entries, rollup, { account, resource })) {
    const row = byHour.get(hourRow.hour) ?? { hour: hourRow.hour, calls: 0, read: 0, floor: 0 };
    row.calls += hourRow.calls;
    row.read += hourRow.read;
    row.floor += hourRow.floor;
    if (hourRow.moved !== undefined) row.moved = (row.moved ?? 0) + hourRow.moved;
    byHour.set(hourRow.hour, row);
  }
  return [...byHour.values()].sort((a, b) => a.hour.localeCompare(b.hour));
}
