/**
 * The pass's recording of the span checks (HEY-48): after each pass, every check of `checks.ts` reads what holds and folds it into its record, which the pool holds in memory. The file is written at most once a minute, by a
 * timer and not by the pass, so a pass waits for no disk and makes no blocking call.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { RunFigures } from "../instance-health/health-figures.types.ts";
import { poolFigures } from "../pool-start/pool-figures.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { SPAN_CHECKS, type SpanCheck, type SpanInput } from "./checks.ts";
import { loadSpanRecord, moveAside, saveSpanRecord, spanRecordPath } from "./file.ts";
import { emptySpanRecord, observe, type SpanRecord } from "./record.ts";

/** How long a record may stay in memory before the file is written: the longest the file can lag a pass. */
const FLUSH_MS = 60_000;

/** What a pool holds of one check between passes: its file, the record as it stands and as last written, and the reason it last said for a failure. */
type Held = Readonly<{ file: string; record: SpanRecord | null; written: SpanRecord | null; said: string | null }>;

/** What one pass offers: its pool and the reading it made. */
type Pass = Readonly<{ ctx: PoolContext; input: SpanInput }>;

const HELD = new WeakMap<PoolContext, Map<string, Held>>();
const KEEPING = new WeakMap<PoolContext, Promise<void>>();
const TIMERS = new WeakMap<PoolContext, NodeJS.Timeout>();
const ACTIVE = new Set<PoolContext>();

/**
 * Record the reading `seen` of the pass of `ctx` for every one of `checks`, by default those of `SPAN_CHECKS`. The pass does not wait: readings are folded in turn, behind the one before. A failure of one check is said once for
 * each reason and stops neither the others nor the pass, and the next pass tries again. A state directory that is not there is the board's to make, not a pass's: a read finds no file and a write is skipped, so the record stays in memory.
 */
export function noteSpans(ctx: PoolContext, seen: Pick<SpanInput, "queue" | "at">, checks: readonly SpanCheck[] = SPAN_CHECKS): void {
  const pass = { ctx, input: { ...seen, runs: () => runFiguresAt(ctx, seen.at) } };
  KEEPING.set(ctx, (KEEPING.get(ctx) ?? Promise.resolve()).then(() => keepAll(pass, checks)));
  ACTIVE.add(ctx);
  if (!TIMERS.has(ctx)) TIMERS.set(ctx, setTimeout(() => { TIMERS.delete(ctx); void flushSpans(ctx); }, FLUSH_MS).unref());
}

/** The run figures of `ctx` read at the pass's own time `at`, not at the later `ctx.now()` this runs at, so that a stall's start (and its id) is the same at every pass of it. */
const runFiguresAt = (ctx: PoolContext, at: number): RunFigures => poolFigures({ ...ctx, now: () => at }).runs;

/** Write every record of `ctx` that has changed since it was written, after the readings in hand are folded in. The timer calls it, and so may a stop. Never rejects. */
export async function flushSpans(ctx: PoolContext): Promise<void> {
  await KEEPING.get(ctx);
  clearTimeout(TIMERS.get(ctx));
  TIMERS.delete(ctx);
  const held = HELD.get(ctx) ?? new Map<string, Held>();
  for (const [check, each] of [...held]) {
    const change = await written(ctx, each);
    held.set(check, { ...(held.get(check) ?? each), ...change });
  }
}

/** Write every record of every pool that has one to keep. A test calls it to see what the board would have written within the minute. */
export async function flushAllSpans(): Promise<void> {
  for (const ctx of ACTIVE) await flushSpans(ctx);
}

/** What the write of the record of `each`, under the state folder of `ctx`, changes of what is held: the record it wrote, and the reason it last said for a failure (said once for each reason, so the next flush tries again). A pass may have folded in a newer record meanwhile, so the record itself is never part of it. */
async function written(ctx: PoolContext, each: Held): Promise<Pick<Held, "written" | "said">> {
  const record = each.record;
  if (record === null || record === each.written) return { written: each.written, said: each.said };
  const saved = await attemptAsync(() => saveSpanRecord(spanRecordPath(ctx.settings.stateDir, each.file), record));
  const why = saved.ok ? null : messageOf(saved.error).split("\n")[0];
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
  const why = done.ok ? null : messageOf(done.error).split("\n")[0];
  if (why !== null && why !== before.said) log(`the span record of ${check.check} cannot be kept, so this pass is not in it: ${why}`);
  held.set(check.check, done.ok ? { ...done.value, said: why } : { ...before, said: why });
}

/** What `before` holds of `check` once the reading of `pass` is folded in. The file is read once for a pool, which is its one writer. */
async function keep(before: Held, check: SpanCheck, pass: Pass): Promise<Held> {
  const start = before.record === null ? await loaded(pass.ctx.settings.stateDir, check, pass.input.at) : before;
  const record = observe(start.record as SpanRecord, { at: pass.input.at, holding: check.openNow(pass.input), keepFromMs: check.keepFromMs });
  return { ...start, record };
}

/** The record of `check` (its `file`) in the file under `stateDir`, as held (written already), or a new one begun at `at` when there is none, or the file cannot be read and is moved aside. */
async function loaded(stateDir: string, { file }: SpanCheck, at: number): Promise<Held> {
  const path = spanRecordPath(stateDir, file);
  const read = await attemptAsync(() => loadSpanRecord(path));
  if (read.ok) return { file, record: read.value ?? emptySpanRecord(at), written: read.value, said: null };
  const aside = await moveAside(path, at);
  log(`the span record at ${path} cannot be read (${messageOf(read.error).split("\n")[0]}); it is moved to ${aside} and a new record begins`);
  return { file, record: emptySpanRecord(at), written: null, said: null };
}
