// @ts-check
/**
 * The table the idle-minutes command prints (HEY-297): for each of the last n UTC days, the minutes in which the board had a free slot and queued work, and started nothing. PURE over the queue it is given.
 */
import { attempt, messageOf } from "../../lib/attempt.ts";
import { idleDays } from "./idle-time.ts";
import type { IdleDay } from "./idle-time.types.ts";
import type { MinutesDependencies, MinutesResult } from "./minutes-table.types.ts";

/** The flag that names how many days the table covers. */
export const DAYS_FLAG = "--days=";
const DEFAULT_DAYS = 7;

/** The table of the days `commandArguments` ask for, from the queue `dependencies` reads. */
export function idleMinutes(commandArguments: readonly string[], dependencies: MinutesDependencies): MinutesResult {
  const days = daysOf(commandArguments);
  if (days === null) return { code: 1, out: `idle minutes: ${DAYS_FLAG}<n> takes a whole number of 1 or more` };
  const read = attempt(() => dependencies.queue());
  if (!read.ok) return { code: 1, out: `idle minutes: ${messageOf(read.error)}` };
  const queue = read.value;
  const lead = `Minutes with a free slot, queued work and no start, per UTC day, assuming today's ${queue.max} slot${queue.max === 1 ? "" : "s"}.`;
  const limits = "From the run log, so a day can read high or low: publish and new-ticket runs, pauses and other holds are not in it, and it keeps only each ticket's last events and the last 50 tickets that left the board.";
  return { code: 0, out: [lead, limits, ...idleDays(queue, days, dependencies.now()).map(lineOf)].join("\n") };
}

/** How many days `commandArguments` ask for, or null when they ask for no whole number of 1 or more. PURE. */
function daysOf(commandArguments: readonly string[]): number | null {
  const said = commandArguments.find((argument) => argument.startsWith(DAYS_FLAG));
  if (said === undefined) return DEFAULT_DAYS;
  const days = Number(said.slice(DAYS_FLAG.length));
  return Number.isSafeInteger(days) && days >= 1 ? days : null;
}

/** The line of one day: its `date`, its `minutes`, and `isSoFar` for one that has not ended. PURE. */
const lineOf = ({ date, minutes, isSoFar }: IdleDay): string => `${date}  ${minutes === null ? "no log" : minutes}${isSoFar ? "  (so far)" : ""}`;
