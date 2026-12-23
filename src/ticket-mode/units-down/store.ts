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
  line.startsWith(`${unit}: `) || SYSTEMD_VERBS.some((verb) => line.startsWith(`${verb} ${unit} - `) || line === `${verb} ${unit}.`);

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
