/**
 * What the log store holds of other hosts' failed units (HEY-330): the newest `units down:` line of each host's board, and each listed unit's own last line.
 * @module
 */
import { isName } from "../failure-alerts/errors.ts";
import { GONE_PARTS, GONE_START } from "./gone-units.ts";
import { LINE_START } from "./line.ts";
import type { HostLine, NewestLines, Row, StoredLineOf, UnitAt } from "./store.types.ts";

export const BOARD_UNIT = "atomaut-instance.service";
const DAY_MS = 86_400_000;
const READ_MS = 10_000;
const OWN_LINES_READ = 20;

/**
 * The newest line of each host's board in the 24 hours before `now`. THROWS when the store at `logs` does not answer.
 * @param logs the store's address
 * @param now the time now, in ms
 */
export const hostLines = (logs: string, now: number): Promise<HostLine[]> => newestLines(logs, { start: String.raw`${LINE_START}\[`, count: 1, sinceMs: now - DAY_MS });

/**
 * The newest `units gone:` lines of each host's board since `sinceMs`: as many as one write can be cut into. THROWS when the store at `logs` does not answer.
 * @param logs the store's address
 * @param sinceMs how far back to read
 */
export const goneLines = (logs: string, sinceMs: number): Promise<HostLine[]> => newestLines(logs, { start: String.raw`${GONE_START}\{`, count: GONE_PARTS, sinceMs });

/**
 * The newest lines of each host's board that start in one way. THROWS when the store at `logs` does not answer.
 * @param logs the store's address
 * @param asked how the lines start (`start`, a pattern), how many of each host (`count`) and since when (`sinceMs`)
 */
async function newestLines(logs: string, asked: NewestLines): Promise<HostLine[]> {
  const { start, count, sinceMs } = asked;
  const query = `unit:=${JSON.stringify(BOARD_UNIT)} _msg:~${JSON.stringify(`^ticket:serve: ${start}`)} | first ${count} by (_time desc) partition by (host)`;
  const found = await rows(logs, query, sinceMs);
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
export async function storedLine(logs: string, of: StoredLineOf): Promise<string> {
  const { host, unit, since } = of;
  const query = `host:=${JSON.stringify(host)} unit:=${JSON.stringify(unit)} | sort by (_time desc) | limit ${OWN_LINES_READ}`;
  const found = await rows(logs, query, since - DAY_MS);
  return found.map(({ _msg: message = "" }) => message).find((message) => !isSystemds(message, unit)) ?? "";
}

/** The unit whose journal an update's lines are filed under. */
const UPDATE_UNIT = "atomaut-auto-update.service";

const escaped = (text: string): string => text.replaceAll(/[.\\]/g, String.raw`\$&`);

/** What an update's line about removing one of `units` matches: `atomaut update: ` and then what `removeUnaskedUnits` prints. PURE. */
export const removalPattern = (units: readonly string[]): string => `^atomaut update: REMOVED (${units.map(escaped).join("|")}): `;

/**
 * When an update of each host removed each of `units`, since `sinceMs`: the newest first. THROWS when the store at `logs` does not answer.
 * @param logs the store's address
 * @param units the units' names, each of which passes `isName`
 * @param sinceMs how far back to read
 */
export async function removals(logs: string, units: readonly string[], sinceMs: number): Promise<UnitAt[]> {
  const pattern = removalPattern(units);
  const found = await rows(logs, `unit:=${JSON.stringify(UPDATE_UNIT)} _msg:~${JSON.stringify(pattern)} | sort by (_time desc)`, sinceMs);
  const removed = new RegExp(pattern);
  return found.flatMap(({ host = "", _msg: message = "", _time: at = "" }) => {
    const unit = removed.exec(message)?.[1];
    return unit === undefined ? [] : { host, unit, at: Date.parse(at) };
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
