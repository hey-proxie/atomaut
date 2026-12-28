#!/usr/bin/env node
/**
 * `node src/ticket-mode/idle-queue/minutes.ts --days=<n>`: for each of the last n UTC days (7 when not said), the minutes in which the board had a free slot and queued work, and started nothing (HEY-297). It reads the board's run
 * log and writes nothing. Exit 0 with the table, 1 when the queue cannot be read or `--days` is no whole number of 1 or more.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { queueFileOf } from "../../install/instance-queue.ts";
import { refuseUnknownFlags } from "../../lib/cli-flags.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { readQueueAt } from "../queue-store/read.ts";
import { hostSettingsOf } from "../worktree-command.ts";
import { DAYS_FLAG, idleMinutes } from "./minutes-table.ts";
import type { MinutesResult } from "./minutes-table.types.ts";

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
