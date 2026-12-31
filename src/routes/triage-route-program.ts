/**
 * This module never labels, comments, edits or sends because of an answer: the order's text is agent-written state and the provider is a third party.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { flagValue, refuseUnknownFlags } from "../lib/cli-flags.ts";
import { CommandStopError } from "../lib/processes/command-end.ts";
import type { ErrorWithCode } from "./index.types.ts";
import type { AskedFacts, DayCount, DigestDay, DigestShare, PartialLine } from "./triage-route.types.ts";
/**
 * The non-blank lines of a log's text.
 * @param text the log's text
 */
const nonBlankLines = (text: string): string[] => text.split("\n").filter((line) => line.trim() !== "");

/**
 * The digest log sits beside the wake ledger, the way every other piece of the tick's state does.
 * @param ledgerPath the path of the wake ledger
 */
export const digestPathFrom = (ledgerPath: string): string => join(dirname(ledgerPath), "triage-digest");

/** The share of a day's asks held for the digest under which the day is a ledger incident, once it holds {@link INCIDENT_MIN_ASKS} asks (chairman, a11ign#4627). */
export const DIGEST_SHARE_FLOOR = 0.05;
export const INCIDENT_MIN_ASKS = 50;
const PERCENT = 100;

const percent = (share: number): string => `${(share * PERCENT).toFixed(1)}%`;

/**
 * Prints the digest share per day, from the log named by `--log` or else the wake ledger's digest log.
 * The host config is imported inside this function and not at the top, because the modules that know the host resolve its checkout on import, which routing must not need.
 */
export async function main(): Promise<void> {
  refuseUnknownFlags(["--log="], { entry: new URL("triage-route.ts", import.meta.url).href, command: "node src/routes/triage-route.ts" });
  let path = flagValue(process.argv, "log");
  if (path === undefined) {
    const { stateEntryPath } = await import("../host/host-config.ts");
    path = digestPathFrom(stateEntryPath("wake-ledger"));
  }
  const reading = digestShareByDay(readDigestText(path));
  process.stdout.write(`${formatDigestShare(reading)}\n`);
}

/**
 * The digest log's text, or "" when there is no log yet. A log that cannot be read ends the run.
 * @param path the digest log's file
 */
function readDigestText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as ErrorWithCode)?.code === "ENOENT") return "";
    failUnreadableLog(error);
  }
}

function failUnreadableLog(error: unknown): never {
  throw new CommandStopError(`CANNOT ASK: the digest log could not be read (${(error as ErrorWithCode)?.code ?? "unknown error"}). That is a failed read, NOT a day with no asks.`, 2);
}

/**
 * THE DIGEST SHARE PER DAY, from the log's `asked` lines. A line that is not JSON, or an `asked` line without a time and a held flag, is counted and not guessed at: a share over lines
 * that were skipped silently would look complete and be wrong by exactly those. A day is an incident under {@link DIGEST_SHARE_FLOOR} over at least {@link INCIDENT_MIN_ASKS} asks.
 * @param text the digest log's contents
 */
export function digestShareByDay(text: string): DigestShare {
  const byDay = new Map<string, DayCount>();
  let unreadable = 0;
  for (const raw of nonBlankLines(text)) unreadable += tallyLine(raw, byDay);
  const days = byDay.entries().toArray().toSorted(([a], [b]) => Number(a > b) - Number(a < b)).map(([day, { asked, held }]): DigestDay => {
    const share = held / asked;
    return { day, asked, held, share, incident: asked >= INCIDENT_MIN_ASKS && share < DIGEST_SHARE_FLOOR };
  });
  return { days, unreadable };
}

/**
 * Counts one line of the log into its day. Returns 1 when the line cannot be read, else 0.
 * @param raw the line
 * @param byDay the asks counted so far, per UTC day
 */
function tallyLine(raw: string, byDay: Map<string, DayCount>): number {
  const line = parseLine(raw);
  if (line === undefined) return 1;
  if (typeof line !== "object" || line === null || !("asked" in line)) return 0;
  const { at, held } = line.asked ?? {};
  if (typeof held !== "boolean" || typeof at !== "number" || !Number.isFinite(at)) return 1;
  countAsk({ at, held }, byDay);
  return 0;
}

/**
 * The line as JSON, or undefined when it is not JSON.
 * @param raw the line
 */
function parseLine(raw: string): PartialLine | undefined {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function countAsk(ask: AskedFacts, byDay: Map<string, DayCount>): void {
  const day = new Date(ask.at).toISOString().slice(0, 10);
  const count = byDay.get(day) ?? { asked: 0, held: 0 };
  count.asked += 1;
  if (ask.held) count.held += 1;
  byDay.set(day, count);
}

/**
 * The reading a person reads: a line per day, and an incident line under it for each day that is one.
 * @param share the result of digestShareByDay
 * @param share.days the days read, one per UTC day, in order
 * @param share.unreadable the lines that could not be read
 */
export function formatDigestShare({ days, unreadable }: DigestShare): string {
  if (days.length === 0) return ["No asked orders in the triage digest log.", ...(unreadable === 0 ? [] : [`${unreadable} line(s) could not be read.`])].join("\n");
  return [
    "Triage digest share per day (UTC), held of asked:",
    ...days.map((d) => `${d.day}  ${d.held} of ${d.asked}  ${percent(d.share)}`),
    ...days.filter((d) => d.incident).map((d) => `LEDGER INCIDENT: ${d.day} wake-triage digest share ${percent(d.share)} (${d.held} of ${d.asked} asks) is under ${percent(DIGEST_SHARE_FLOOR)}.`),
    ...(unreadable === 0 ? [] : [`${unreadable} line(s) could not be read and are not in this reading.`]),
  ].join("\n");
}
