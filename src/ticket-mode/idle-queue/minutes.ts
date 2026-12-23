#!/usr/bin/env node
/**
 * `node src/ticket-mode/idle-queue/minutes.ts --days=<n>`: for each of the last n UTC days (7 when not said), the minutes in which the board had a free slot and queued work, and started nothing (HEY-297). It reads the board's run
 * log and writes nothing. Exit 0 with the table, 1 when the queue cannot be read or `--days` is no whole number of 1 or more.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { attempt, messageOf } from "../../lib/attempt.ts";
import { refuseUnknownFlags } from "../../lib/cli-flags.ts";
import { queueFileOf } from "../../install/instance-queue.ts";
import { readQueueAt } from "../queue-store/read.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { hostSettingsOf } from "../worktree-command.ts";
import { idleDays, type IdleDay } from "./idle-time.ts";

const DAYS_FLAG = "--days=";
const DEFAULT_DAYS = 7;

/** What the command reads: the board's queue, and the clock. */
export type MinutesDeps = Readonly<{ queue: () => Queue; now: () => number }>;

/** The command's exit code, and what it prints: on stderr when the code is not 0. */
export type MinutesResult = Readonly<{ code: 0 | 1; out: string }>;

/** The table of the days `args` ask for, from the queue `deps` reads. */
export function idleMinutes(args: readonly string[], deps: MinutesDeps): MinutesResult {
  const days = daysOf(args);
  if (days === null) return { code: 1, out: `idle minutes: ${DAYS_FLAG}<n> takes a whole number of 1 or more` };
  const read = attempt(() => deps.queue());
  if (!read.ok) return { code: 1, out: `idle minutes: ${messageOf(read.error)}` };
  const queue = read.value;
  const lead = `Minutes with a free slot, queued work and no start, per UTC day, assuming today's ${queue.max} slot${queue.max === 1 ? "" : "s"}.`;
  const limits = "From the run log, so a day can read high or low: publish and new-ticket runs, pauses and other holds are not in it, and it keeps only each ticket's last events and the last 50 tickets that left the board.";
  return { code: 0, out: [lead, limits, ...idleDays(queue, days, deps.now()).map(lineOf)].join("\n") };
}

/** How many days `args` ask for, or null when they ask for no whole number of 1 or more. PURE. */
function daysOf(args: readonly string[]): number | null {
  const said = args.find((arg) => arg.startsWith(DAYS_FLAG));
  if (said === undefined) return DEFAULT_DAYS;
  const days = Number(said.slice(DAYS_FLAG.length));
  return Number.isInteger(days) && days >= 1 ? days : null;
}

/** The line of one day: its `date`, its `minutes`, and `isSoFar` for one that has not ended. PURE. */
const lineOf = ({ date, minutes, isSoFar }: IdleDay): string => `${date}  ${minutes ?? "no log"}${isSoFar ? "  (so far)" : ""}`;

/** Prints what `result` says, and returns its exit code. */
function printed(result: MinutesResult): number {
  (result.code === 0 ? process.stdout : process.stderr).write(`${result.out}\n`);
  return result.code;
}

/** The queue of this machine's board, read and not written. */
function hostQueue(): Queue {
  const settings = hostSettingsOf(process.env);
  return readQueueAt(queueFileOf(settings), settings.max);
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  refuseUnknownFlags([DAYS_FLAG], { entry: import.meta.url, command: "node src/ticket-mode/idle-queue/minutes.ts" });
  process.exitCode = printed(idleMinutes(process.argv.slice(2), { queue: hostQueue, now: Date.now }));
}
