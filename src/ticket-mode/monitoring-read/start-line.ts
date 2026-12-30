/**
 * What a board that reads the store through the read door says once per start (HEY-592): whether it can read, with the figures of the last hour, so that the log store itself shows that the path works.
 * The line states its own level: its words (`failed`, `error`) would else have the collector count it as an error.
 * @module
 */
import { iso } from "../../monitoring/read-door/asked.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { askDoor } from "./door-client.ts";
import { safeWords } from "./scrub.ts";
import type { StartLineInput, StoreHour } from "./start-line.types.ts";

const HOUR_MS = 3_600_000;

/** Reads the failures of the hour before `now` through the door at `address`, and says with `say`, in one line, what it read, or why it could not. */
export async function sayStoreRead({ address, now, say = log }: StartLineInput): Promise<void> {
  const started = performance.now();
  try {
    say(await readLine(address, now, started));
  } catch (error) {
    const why = messageOf(error);
    say(`monitoring: the other host's store could not be read: ${why} level=warn`);
  }
}

/** The line of the hour before `now` read through the door at `address`, in a read that began at `started`. */
async function readLine(address: string, now: number, started: number): Promise<string> {
  const hour = await lastHour(address, now);
  const tookMs = performance.now() - started;
  return lineOf(hour, Math.round(tookMs));
}

async function lastHour(address: string, now: number): Promise<StoreHour> {
  const { status, body } = await askDoor(address, "errors", new URLSearchParams({ since: String(now - HOUR_MS), until: String(now) }));
  if (status !== 200) throw new Error(safeWords(body["error"]));
  return body as StoreHour;
}

/** The window `since` to `until` of a read that took `tookMs`: how many `failedUnits`, how many kinds of `errors`, the total of their lines and the rows `hidden`. PURE. */
function lineOf({ since, until, failedUnits, errors, hidden }: StoreHour, tookMs: number): string {
  const total = errors.reduce((sum, { total: lines }) => sum + lines, 0);
  return `monitoring: read the other host's store from ${iso(since)} to ${iso(until)}: ${failedUnits.length} failed units, ${errors.length} error kinds, ${total} error lines, ${hidden} rows hidden, in ${tookMs} ms level=info`;
}
