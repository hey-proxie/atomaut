#!/usr/bin/env node
/**
 * `atomaut ticket:queue-export`: write the board's whole queue back into `queue.json`, the one file a release from before the database reads (HEY-274, ADR 0024).
 *
 * IT IS THE STEP BEFORE GOING BACK to such a release, with the instance stopped, so the command refuses while the service runs. Beside a board that runs in another way it is harmless: that board's next save takes the export back. The database
 * stays, marked, and a newer release that starts on the exported file moves it in again and sets the old database aside. Exit 0 when the file holds the queue, 1 when it could not be written.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { attempt, messageOf } from "../../lib/attempt.ts";
import { refuseUnknownFlags } from "../../lib/cli-flags.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import { queueFileOf } from "../../install/instance-queue.ts";
import { defaultServiceDependencies, serviceState } from "../../install/service.ts";
import { queueAsRead, saveQueue } from "./queue.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketSettings } from "../settings/settings.ts";
import { hostSettingsOf } from "../worktree-command.ts";
import { QueueDatabase } from "./database.ts";
import { DATABASE_FILE, namesDatabase } from "./outside-file.ts";

/** What the command reads: the board's settings, and whether its instance runs as a service. */
export type ExportDeps = Readonly<{ settings: () => Pick<TicketSettings, "stateDir" | "max">; isRunning: () => boolean }>;

/** The command's exit code, and the line it prints: on stderr when the code is not 0. */
export type ExportResult = Readonly<{ code: 0 | 1; out: string }>;

/** Write the queue of the board `deps` names whole into its `queue.json`. */
export function exportQueue(deps: ExportDeps): ExportResult {
  const written = attempt((): ExportResult => {
    if (deps.isRunning()) return { code: 1, out: "ticket:queue-export: the instance is running, and would write over the file: run `atomaut stop instance` first" };
    const board = deps.settings();
    return exported(queueFileOf(board), board.max);
  });
  return written.ok ? written.value : { code: 1, out: `ticket:queue-export: ${messageOf(written.error)}` };
}

/** Write the database beside the `queue.json` at `path` into it, for a queue of `max` workers when it names none. A file that names no database is left: an older release may have saved newer state in it. */
function exported(path: string, max: number): ExportResult {
  if (!existsSync(path) || !namesDatabase(JSON.parse(readFileSync(path, "utf8")))) return { code: 0, out: `${path} names no database, so there is nothing to export` };
  const databasePath = join(dirname(path), DATABASE_FILE);
  if (!existsSync(databasePath)) throw new Error(`${databasePath} is not there`);
  const database = QueueDatabase.open(databasePath);
  const written = attempt(() => database.exportTo((saved) => saveQueue(path, forOlderRelease(queueAsRead(saved, max)))));
  database.close();
  if (!written.ok) throw written.error;
  return { code: 0, out: `${path} holds the whole queue again: an older release can start on it` };
}

/** `queue` without the CI totals: an older release does not know them and reads those runs again, so with both they would count twice once this release is back. PURE. */
const forOlderRelease = (queue: Queue): Queue =>
  (queue.ciSpend === undefined ? queue : { ...queue, ciSpend: Object.fromEntries(Object.entries(queue.ciSpend).map(([key, record]) => [key, withoutKeys(record, "total")])) });

/** Prints the line of `result`, and returns its exit code. */
function printed(result: ExportResult): number {
  (result.code === 0 ? process.stdout : process.stderr).write(`${result.out}\n`);
  return result.code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  refuseUnknownFlags([], { entry: import.meta.url, command: "atomaut ticket:queue-export" });
  process.exitCode = printed(exportQueue({ settings: () => hostSettingsOf(process.env), isRunning: () => serviceState("instance", defaultServiceDependencies()) === "running" }));
}
