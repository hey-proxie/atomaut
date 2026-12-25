/**
 * The pass's recording of the span checks (HEY-48): after each pass, every check of `checks.ts` reads what holds and folds it into its record, which the pool holds in memory. The file is written at most once a minute, by a
 * timer and not by the pass, so a pass waits for no disk and makes no blocking call.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { RunFigures } from "../instance-health/health-figures.types.ts";
import { poolFigures } from "../pool-start/pool-figures.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { SPAN_CHECKS } from "./checks.ts";
import type { SpanCheck, SpanInput } from "./checks.types.ts";
import { loadSpanRecord, moveAside, saveSpanRecord, spanRecordPath } from "./file.ts";
import type { Held, Pass } from "./note.types.ts";
import { emptySpanRecord, observe } from "./record.ts";
import type { SpanRecord } from "./record.types.ts";

/** How long a record may stay in memory before the file is written: the longest the file can lag a pass. */
const FLUSH_MS = 60_000;

const HELD = new WeakMap<PoolContext, Map<string, Held>>();
const KEEPING = new WeakMap<PoolContext, Promise<void>>();
const TIMERS = new WeakMap<PoolContext, NodeJS.Timeout>();
const ACTIVE = new Set<PoolContext>();

/**
 * Record the reading `seen` of the pass of `context` for every one of `checks`, by default those of `SPAN_CHECKS`. The pass does not wait: readings are folded in turn, behind the one before. A failure of one check is said once for
 * each reason and stops neither the others nor the pass, and the next pass tries again. A state directory that is not there is the board's to make, not a pass's: a read finds no file and a write is skipped, so the record stays in memory.
 */
export function noteSpans(context: PoolContext, seen: Pick<SpanInput, "queue" | "at">, checks: readonly SpanCheck[] = SPAN_CHECKS): void {
  const pass = { ctx: context, input: { ...seen, runs: () => runFiguresAt(context, seen.at) } };
  KEEPING.set(context, keepAfter(KEEPING.get(context), pass, checks));
  ACTIVE.add(context);
  if (!TIMERS.has(context)) TIMERS.set(context, setTimeout(() => { TIMERS.delete(context); void flushSpans(context); }, FLUSH_MS).unref());
}

/** Keep the readings of `pass` for `checks`, once `previous`, the readings kept before them, is done. */
async function keepAfter(previous: Promise<void> | undefined, pass: Pass, checks: readonly SpanCheck[]): Promise<void> {
  await previous;
  await keepAll(pass, checks);
}

/** The run figures of `context` read at the pass's own time `at`, not at the later `ctx.now()` this runs at, so that a stall's start (and its id) is the same at every pass of it. */
const runFiguresAt = (context: PoolContext, at: number): RunFigures => poolFigures({ ...context, now: () => at }).runs;

/** Write every record of `context` that has changed since it was written, after the readings in hand are folded in. The timer calls it, and so may a stop. Never rejects. */
export async function flushSpans(context: PoolContext): Promise<void> {
  await KEEPING.get(context);
  clearTimeout(TIMERS.get(context));
  TIMERS.delete(context);
  const held = HELD.get(context) ?? new Map<string, Held>();
  // eslint-disable-next-line unicorn/no-useless-spread -- the loop awaits, and a check added meanwhile must not be read by it, so the entries are copied first
  for (const [check, each] of [...held]) {
    const change = await written(context, each);
    held.set(check, { ...(held.get(check) ?? each), ...change });
  }
}

/** Write every record of every pool that has one to keep. A test calls it to see what the board would have written within the minute. */
export async function flushAllSpans(): Promise<void> {
  for (const context of ACTIVE) await flushSpans(context);
}

/** What the write of the record of `each`, under the state folder of `context`, changes of what is held: the record it wrote, and the reason it last said for a failure (said once for each reason, so the next flush tries again). A pass may have folded in a newer record meanwhile, so the record itself is never part of it. */
async function written(context: PoolContext, each: Held): Promise<Pick<Held, "written" | "said">> {
  const record = each.record;
  if (record === null || record === each.written) return { written: each.written, said: each.said };
  const saved = await attemptAsync(() => saveSpanRecord(spanRecordPath(context.settings.stateDir, each.file), record));
  const why = saved.ok ? null : messageOf(saved.error).split("\n", 1)[0];
  if (why !== null && why !== each.said) log(`the span record in ${each.file} cannot be written, so it is kept in memory and tried again: ${why}`);
  return { written: saved.ok && saved.value ? record : each.written, said: why };
}

/** Fold the reading of `pass` into each of `checks`, in turn. Never rejects. */
async function keepAll(pass: Pass, checks: readonly SpanCheck[]): Promise<void> {
  const held = HELD.get(pass.ctx) ?? new Map<string, Held>();
  HELD.set(pass.ctx, held);
  for (const check of checks) await keepOne(held, check, pass);
}

/** Fold the reading of `pass` into the record of `check` that `held` has, and say why once when that fails. */
async function keepOne(held: Map<string, Held>, check: SpanCheck, pass: Pass): Promise<void> {
  const before = held.get(check.check) ?? { file: check.file, record: null, written: null, said: null };
  const done = await attemptAsync(() => keep(before, check, pass));
  const why = done.ok ? null : messageOf(done.error).split("\n", 1)[0];
  if (why !== null && why !== before.said) log(`the span record of ${check.check} cannot be kept, so this pass is not in it: ${why}`);
  held.set(check.check, done.ok ? { ...done.value, said: why } : { ...before, said: why });
}

/** What `before` holds of `check` once the reading of `pass` is folded in. The file is read once for a pool, which is its one writer. */
async function keep(before: Held, check: SpanCheck, pass: Pass): Promise<Held> {
  const start = before.record === null ? await loaded(pass.ctx.settings.stateDir, check, pass.input.at) : before;
  const record = observe(start.record as SpanRecord, { at: pass.input.at, holding: check.openNow(pass.input), keepFromMs: check.keepFromMs });
  return { ...start, record };
}

/** The record of `check` (its `file`) in the file under `stateDirectory`, as held (written already), or a new one begun at `at` when there is none, or the file cannot be read and is moved aside. */
async function loaded(stateDirectory: string, { file }: SpanCheck, at: number): Promise<Held> {
  const path = spanRecordPath(stateDirectory, file);
  const read = await attemptAsync(() => loadSpanRecord(path));
  if (read.ok) return { file, record: read.value ?? emptySpanRecord(at), written: read.value, said: null };
  const aside = await moveAside(path, at);
  log(`the span record at ${path} cannot be read (${messageOf(read.error).split("\n", 1)[0]}); it is moved to ${aside} and a new record begins`);
  return { file, record: emptySpanRecord(at), written: null, said: null };
}
