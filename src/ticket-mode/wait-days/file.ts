/**
 * The file of the day record of queued waits (HEY-33), `wait-days.json` beside the queue, and the pass's write of it.
 *
 * IT IS A FILE OF ITS OWN, NOT PART OF `queue.json`: the queue drops finished entries and is rewritten every pass, while this has to last a week and more, over restarts and updates.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { attempt, messageOf } from "../../lib/attempt.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { askAboutLongWaits, confirmedMerges } from "./confirm.ts";
import { emptyWaitDays, heldWaits, recordDay, type RecordedWait, type WaitDays } from "./record.ts";

/** Where the board of `stateDir` keeps the record: beside the queue, in its tickets directory. */
export const waitDaysPath = (stateDir: string): string => join(stateDir, "tickets", "wait-days.json");

/** What a pool holds of the record between passes: the record as it last read or wrote it, and the reason it last said for a failure. */
type Held = Readonly<{ record: WaitDays | null; said: string | null }>;

const HELD = new WeakMap<PoolContext, Held>();

/** What one pass saw: its pool, the queue as it left it, and when. */
type Pass = Readonly<{ ctx: PoolContext; queue: Queue; at: number }>;

/**
 * Fold the waits of the `queue` at `at` into the record in `ctx`'s state directory, and write it when that changed it. The file is read once for a pool, which is its one writer. A file that cannot be read or written is left
 * as it is and said once for each reason, and the next pass tries again. A state directory that is not there is the board's to make, not a pass's: nothing is written then.
 */
export function noteWaitDay(ctx: PoolContext, queue: Queue, at: number): void {
  if (!existsSync(ctx.settings.stateDir)) return;
  const held = HELD.get(ctx) ?? { record: null, said: null };
  const path = waitDaysPath(ctx.settings.stateDir);
  const kept = attempt(() => keep(held.record ?? loadWaitDays(path), path, { ctx, queue, at }));
  const why = kept.ok ? null : messageOf(kept.error).split("\n")[0];
  if (why !== null && why !== held.said) log(`the record of queued waits cannot be kept, so this pass is not in it: ${why}`);
  HELD.set(ctx, { record: kept.ok ? kept.value : held.record, said: why });
}

/** The record `before`, null for none yet, with the waits the `queue` holds at `at` folded in, saved to `path` when that changed it. The code host of `ctx` is asked about the long ones: see `confirm.ts`. */
function keep(before: WaitDays | null, path: string, { ctx, queue, at }: Pass): WaitDays {
  const waits = heldWaits(queue, at, { record: before, confirmed: confirmedMerges(ctx) });
  askAboutLongWaits(ctx, waits, at);
  const next = recordDay(before ?? emptyWaitDays(at), waits, at);
  if (next !== before) saveWaitDays(path, next);
  return next;
}

/** The record in the file at `path`, read with `readText`, or null when there is no file yet. THROWS when it cannot be read or is no record: read as empty, the days already kept would be written over. */
export function loadWaitDays(path: string, readText: (file: string) => string = (file) => readFileSync(file, "utf8")): WaitDays | null {
  const read = attempt(() => readText(path));
  if (!read.ok) {
    if ((read.error as NodeJS.ErrnoException)?.code === "ENOENT") return null;
    throw read.error;
  }
  const parsed: unknown = JSON.parse(read.value);
  if (!isRecord(parsed)) throw new Error(`${path} is not a record of queued waits`);
  return parsed;
}

/** Replace the file at `path` with `record`, whole: write beside it, then rename over it. */
export function saveWaitDays(path: string, record: WaitDays): void {
  mkdirSync(dirname(path), { recursive: true });
  const next = `${path}.next`;
  writeFileSync(next, `${JSON.stringify(record)}\n`);
  renameSync(next, path);
}

/** Whether `value` is an object that is no list and not null. PURE. */
const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether `value` is what {@link saveWaitDays} writes: a part that is missing or malformed is not an empty one. PURE. */
function isRecord(value: unknown): value is WaitDays {
  if (!isPlainObject(value) || typeof value.since !== "string" || !isPlainObject(value.days)) return false;
  return Object.values(value.days).every((day) => isPlainObject(day) && isPlainObject(day.waits) && Object.values(day.waits).every(isWait));
}

/** Whether `value` is one recorded wait. PURE. */
function isWait(value: unknown): value is RecordedWait {
  if (!isPlainObject(value)) return false;
  const named = [value.key, value.on, value.kind, value.pull ?? ""].every((part) => typeof part === "string");
  return named && [value.since, value.seen].every(Number.isFinite) && typeof value.merged === "boolean";
}
