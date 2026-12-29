/**
 * The file of the day record of queued waits (HEY-33), `wait-days.json` beside the queue, and the pass's write of it.
 *
 * IT IS A FILE OF ITS OWN, NOT PART OF `queue.json`: the queue drops finished entries and is rewritten every pass, while this has to last a week and more, over restarts and updates.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

import { attempt, messageOf } from "../../lib/attempt.ts";
import { forgetIfLost, readKept, writeKept } from "../../lib/state-files/kept-writes.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { askAboutLongWaits, confirmedMerges } from "./confirm.ts";
import type { Held, Pass, ReadText } from "./file.types.ts";
import { recordFileWaits } from "./file-waits.ts";
import { emptyWaitDays, heldWaits, recordDay } from "./record.ts";
import type { RecordedWait, WaitDays } from "./record.types.ts";

/** Where the board of `stateDirectory` keeps the record: beside the queue, in its tickets directory. */
export const waitDaysPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "wait-days.json");

const HELD = new WeakMap<PoolContext, Held>();

/**
 * Fold the waits of the `queue` at `at` into the record in `context`'s state directory, and write it when that changed it. The file is read once for a pool, which is its one writer. A file that cannot be read or written is left
 * as it is and said once for each reason, and the next pass tries again. A state directory that is not there is the board's to make, not a pass's: nothing is written then.
 * @param context the pool whose state directory keeps the record
 * @param queue the queue as the pass left it
 * @param at the pass's time
 */
export function noteWaitDay(context: PoolContext, queue: Queue, at: number): void {
  if (!existsSync(context.settings.stateDir)) return;
  const held = HELD.get(context) ?? { record: null, said: null };
  const path = waitDaysPath(context.settings.stateDir);
  const kept = attempt(() => keep(held.record ?? loadWaitDays(path), path, { context, queue, at }));
  const why = kept.ok ? null : messageOf(kept.error).split("\n", 1)[0];
  if (why !== null && why !== held.said) log(`the record of queued waits cannot be kept, so this pass is not in it: ${why}`);
  HELD.set(context, { record: kept.ok ? kept.value : held.record, said: why });
  forgetIfLost(path, () => { HELD.delete(context); });
}

/**
 * The record `before`, null for none yet, with the waits the `queue` holds at `at` folded in, saved to `path` when that changed it. The code host of `context` is asked about the long ones: see `confirm.ts`.
 * @param before the record so far, or null
 * @param path the file it is kept in
 * @param pass what the pass saw
 */
function keep(before: WaitDays | null, path: string, pass: Pass): WaitDays {
  const { context, queue, at } = pass;
  const waits = heldWaits(queue, at, { record: before ?? undefined, confirmed: confirmedMerges(context) });
  askAboutLongWaits(context, waits, at);
  const next = recordFileWaits(recordDay(before ?? emptyWaitDays(at), waits, at), queue, at);
  if (next !== before) saveWaitDays(path, next);
  return next;
}

/**
 * The record in the file at `path`, read with `readText`, or null when there is no file yet. THROWS when it cannot be read or is no record: read as empty, the days already kept would be written over.
 * @param path the file the record is kept in
 * @param readText reads the file
 */
export function loadWaitDays(path: string, readText: ReadText = keptOrMissing): WaitDays | null {
  const read = attempt(() => readText(path));
  if (!read.ok) {
    if ((read.error as NodeJS.ErrnoException)?.code === "ENOENT") return null;
    throw read.error;
  }
  const parsed: unknown = JSON.parse(read.value);
  if (!isRecord(parsed)) throw new Error(`${path} is not a record of queued waits`);
  return parsed;
}

/**
 * Replace the file at `path` with `record`, whole: write beside it, then rename over it.
 * @param path the file the record is kept in
 * @param record the record to keep
 */
export function saveWaitDays(path: string, record: WaitDays): void {
  void writeKept(path, `${JSON.stringify(record)}\n`);
}

function keptOrMissing(path: string): string {
  const text = readKept(path);
  if (text === null) throw Object.assign(new Error(`ENOENT: no such file, ${path}`), { code: "ENOENT" });
  return text;
}

/** Whether `value` is an object that is no list and not null. PURE. */
const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether `value` is what {@link saveWaitDays} writes: a part that is missing or malformed is not an empty one. PURE. */
function isRecord(value: unknown): value is WaitDays {
  if (!isPlainObject(value) || typeof value.since !== "string" || !isPlainObject(value.days)) return false;
  return Object.values(value.days).every((day) => isPlainObject(day) && isPlainObject(day.waits) && Object.values(day.waits).every(isWait) && (day.files === undefined || isFileDay(day.files)));
}

/** Whether `value` is a day's file figures. PURE. */
function isFileDay(value: unknown): boolean {
  if (!isPlainObject(value) || !isPlainObject(value.overrides) || !isPlainObject(value.free)) return false;
  return Object.values(value.overrides).every((each) => isPlainObject(each) && Number.isFinite(each.at)) && Object.values(value.free).every((each) => isPlainObject(each) && Number.isFinite(each.minutes) && Number.isFinite(each.last));
}

/** Whether `value` is one recorded wait. PURE. */
function isWait(value: unknown): value is RecordedWait {
  if (!isPlainObject(value)) return false;
  const isNamed = [value.key, value.on, value.kind, value.pull ?? ""].every((part) => typeof part === "string");
  return isNamed && [value.since, value.seen].every(Number.isFinite) && typeof value.merged === "boolean";
}
