/**
 * What the log store holds of other hosts' failed units (HEY-330): the newest `units down:` line of each host's board, and each listed unit's own last line.
 * @module
 */
import { isName } from "../failure-alerts/errors.ts";
import { LINE_START } from "./line.ts";

const BOARD_UNIT = "atomaut-instance.service";
const DAY_MS = 86_400_000;
const READ_MS = 10_000;
const OWN_LINES_READ = 20;

/** The newest line of one host's board, and when it was written. */
export type HostLine = Readonly<{ host: string; message: string; at: number }>;

type Row = Readonly<Record<string, string>>;

/**
 * The newest line of each host's board in the 24 hours before `now`. THROWS when the store at `logs` does not answer.
 * @param logs the store's address
 * @param now the time now, in ms
 */
export async function hostLines(logs: string, now: number): Promise<HostLine[]> {
  const query = `unit:=${JSON.stringify(BOARD_UNIT)} _msg:~${JSON.stringify(`^ticket:serve: ${LINE_START}\\[`)} | first 1 by (_time desc) partition by (host)`;
  const found = await rows(logs, query, now - DAY_MS);
  return found.map(({ host = "", _msg: message = "", _time: at = "" }) => ({ host, message, at: Date.parse(at) })).filter(({ host }) => isName(host));
}

async function rows(logs: string, query: string, sinceMs: number): Promise<Row[]> {
  const body = new URLSearchParams({ query, start: new Date(sinceMs).toISOString() });
  const response = await fetch(`${logs}/select/logsql/query`, { method: "POST", body, signal: AbortSignal.timeout(READ_MS) });
  const text = await response.text();
  if (!response.ok) throw new Error(`${logs} answered ${response.status}: ${text.slice(0, 200)}`);
  return text.split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as Row);
}

/** What systemd says it does to a unit, before the unit's name. */
const SYSTEMD_VERBS = ["Starting", "Started", "Stopping", "Stopped", "Finished", "Failed to start"];

/** Whether `line` is one systemd wrote about `unit`, which the store files under the unit as it does the unit's own: a unit's own `Failed to bind` is not. */
const isSystemds = (line: string, unit: string): boolean =>
  line.startsWith(`${unit}: `) || SYSTEMD_VERBS.some((verb) => line.startsWith(`${verb} ${unit}`));

/**
 * The newest line the process of `unit` on `host` wrote since a day before `since`, or "" when the store has none. THROWS when it does not answer.
 * @param logs the store's address
 * @param of the unit, its host and since when it has been failed
 */
export async function storedLine(logs: string, of: Readonly<{ host: string; unit: string; since: number }>): Promise<string> {
  const { host, unit, since } = of;
  const query = `host:=${JSON.stringify(host)} unit:=${JSON.stringify(unit)} | sort by (_time desc) | limit ${OWN_LINES_READ}`;
  const found = await rows(logs, query, since - DAY_MS);
  return found.map(({ _msg: message = "" }) => message).find((message) => !isSystemds(message, unit)) ?? "";
}

/** The unit whose journal an update's lines are filed under. */
const UPDATE_UNIT = "atomaut-auto-update.service";

/** A unit of a host, and when something was last said of it, in ms. */
export type UnitAt = Readonly<{ host: string; unit: string; at: number }>;

const escaped = (text: string): string => text.replace(/[.\\]/g, "\\$&");

/** What an update's line about removing one of `units` matches: `atomaut update: ` and then what `removeUnaskedUnits` prints. PURE. */
export const removalPattern = (units: readonly string[]): string => `^atomaut update: REMOVED (${units.map(escaped).join("|")}): `;

/**
 * When an update of each host removed each of `units`, since `sinceMs`: the newest first. THROWS when the store at `logs` does not answer.
 * @param logs the store's address
 * @param units the units' names, each of which passes `isName`
 * @param sinceMs how far back to read
 */
export async function removals(logs: string, units: readonly string[], sinceMs: number): Promise<UnitAt[]> {
  const query = `unit:=${JSON.stringify(UPDATE_UNIT)} _msg:~${JSON.stringify(removalPattern(units))} | sort by (_time desc)`;
  const found = await rows(logs, query, sinceMs);
  const removed = new RegExp(removalPattern(units));
  return found.flatMap(({ host = "", _msg: message = "", _time: at = "" }) => {
    const unit = removed.exec(message)?.[1];
    return unit === undefined ? [] : [{ host, unit, at: Date.parse(at) }];
  });
}

/**
 * When each of `units` last failed on each host, since `sinceMs`. THROWS when the store at `logs` does not answer.
 * @param logs the store's address
 * @param units the units' names, each of which passes `isName`
 * @param sinceMs how far back to read
 */
export async function lastFailures(logs: string, units: readonly string[], sinceMs: number): Promise<UnitAt[]> {
  const named = units.map((unit) => JSON.stringify(unit)).join(",");
  const found = await rows(logs, `event:=failed unit:in(${named}) | stats by (host, unit) max(_time) last`, sinceMs);
  return found.map(({ host = "", unit = "", last = "" }) => ({ host, unit, at: Date.parse(last) }));
}
