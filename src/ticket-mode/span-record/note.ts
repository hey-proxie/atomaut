/**
 * The pass's recording of the span checks (HEY-48): after each pass, every check of `checks.ts` reads what holds, folds it into its record, and keeps the file.
 */
import { existsSync } from "node:fs";
import { attempt, messageOf } from "../../lib/attempt.ts";
import { poolFigures } from "../pool-figures.ts";
import type { PoolContext } from "../pool-context.ts";
import { log } from "../pool-state.ts";
import { SPAN_CHECKS, type SpanCheck, type SpanInput } from "./checks.ts";
import { loadSpanRecord, moveAside, saveSpanRecord, spanRecordPath } from "./file.ts";
import { emptySpanRecord, observe, type SpanRecord } from "./record.ts";

/** What a pool holds of one check between passes: the record as it last read or wrote it, and the reason it last said for a failure. */
type Held = Readonly<{ record: SpanRecord | null; said: string | null }>;

/** What one pass offers: its pool and the reading it made. */
type Pass = Readonly<{ ctx: PoolContext; input: SpanInput }>;

const HELD = new WeakMap<PoolContext, Map<string, Held>>();

/**
 * Record the reading `seen` of the pass of `ctx` for every one of `checks`, by default those of `SPAN_CHECKS`. A failure of one check is said once for each reason and stops neither the others nor the pass, and the next pass
 * tries again. A state directory that is not there is the board's to make, not a pass's: nothing is written then.
 */
export function noteSpans(ctx: PoolContext, seen: Pick<SpanInput, "queue" | "at">, checks: readonly SpanCheck[] = SPAN_CHECKS): void {
  if (!existsSync(ctx.settings.stateDir)) return;
  const pass = { ctx, input: { ...seen, runs: () => poolFigures(ctx).runs } };
  const held = HELD.get(ctx) ?? new Map<string, Held>();
  HELD.set(ctx, held);
  for (const check of checks) keepOne(held, check, pass);
}

/** Fold the reading of `pass` into the record of `check` that `held` has, and say why once when that fails. */
function keepOne(held: Map<string, Held>, check: SpanCheck, pass: Pass): void {
  const before = held.get(check.check) ?? { record: null, said: null };
  const done = attempt(() => keep(before.record, check, pass));
  const why = done.ok ? null : messageOf(done.error).split("\n")[0];
  if (why !== null && why !== before.said) log(`the span record of ${check.check} cannot be kept, so this pass is not in it: ${why}`);
  held.set(check.check, { record: done.ok ? done.value : before.record, said: why });
}

/** The record of `check` once the reading of `pass` is folded into `before`, which is null until the file is read: saved when that changed it. The file is read once for a pool, which is its one writer. */
function keep(before: SpanRecord | null, check: SpanCheck, pass: Pass): SpanRecord {
  const path = spanRecordPath(pass.ctx.settings.stateDir, check.file);
  const start = before ?? loaded(path, pass.input.at);
  const next = observe(start, { at: pass.input.at, holding: check.openNow(pass.input), keepFromMs: check.keepFromMs });
  if (next !== start) saveSpanRecord(path, next);
  return next;
}

/** The record in the file at `path`, or a new one begun at `at` when there is none, or the file cannot be read and is moved aside. */
function loaded(path: string, at: number): SpanRecord {
  const read = attempt(() => loadSpanRecord(path));
  if (read.ok) return read.value ?? emptySpanRecord(at);
  const aside = moveAside(path, at);
  log(`the span record at ${path} cannot be read (${messageOf(read.error).split("\n")[0]}); it is moved to ${aside} and a new record begins`);
  return emptySpanRecord(at);
}
