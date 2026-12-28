/**
 * `atomaut ticket:queue-export`: write the board's whole queue back into `queue.json`, the one file a release from before the database reads (HEY-274, ADR 0024).
 *
 * IT IS THE STEP BEFORE GOING BACK to such a release, with the instance stopped, so the command refuses while the service runs. Beside a board that runs in another way it is harmless: that board's next save takes the export back. The database
 * stays, marked, and a newer release that starts on the exported file moves it in again and sets the old database aside. Exit 0 when the file holds the queue, 1 when it could not be written.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { queueFileOf } from "../../install/instance-queue.ts";
import { attempt, messageOf } from "../../lib/attempt.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { QueueDatabase } from "./database.ts";
import type { ExportDependencies, ExportResult } from "./export-command.types.ts";
import { DATABASE_FILE, isInDatabase } from "./outside-file.ts";
import { queueAsRead, saveQueue } from "./queue.ts";

/** Write the queue of the board `dependencies` names whole into its `queue.json`. */
export function exportQueue(dependencies: ExportDependencies): ExportResult {
  const written = attempt((): ExportResult => {
    if (dependencies.isRunning()) return { code: 1, out: "ticket:queue-export: the instance is running, and would write over the file: run `atomaut stop instance` first" };
    const board = dependencies.settings();
    return exported(queueFileOf(board), board.max);
  });
  return written.ok ? written.value : { code: 1, out: `ticket:queue-export: ${messageOf(written.error)}` };
}

/** Write the database beside the `queue.json` at `path` into it, for a queue of `max` workers when it names none. A file that names no database is left: an older release may have saved newer state in it. */
function exported(path: string, max: number): ExportResult {
  if (!existsSync(path) || !isInDatabase(JSON.parse(readFileSync(path, "utf8")))) return { code: 0, out: `${path} names no database, so there is nothing to export` };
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
export function printed(result: ExportResult): number {
  (result.code === 0 ? process.stdout : process.stderr).write(`${result.out}\n`);
  return result.code;
}
