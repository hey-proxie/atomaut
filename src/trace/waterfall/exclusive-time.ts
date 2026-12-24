/**
 * Who has each moment of a row: the phase that began last of those running at it, and the stretches no phase covers.
 */
import { BETWEEN, PHASES } from "./phase-names.ts";
import { classify, normalize } from "./spans.ts";
import { type Cut, type Resolved, type Run, type Span, type WaitSource } from "./waterfall-types.ts";

export const resolve = (cutRun: Cut, now: number): Resolved => ({ ...cutRun, end: cutRun.to ?? now });

/**
 * Cut `[start, end]` at every boundary and give each piece to the phase that began last of those running over it, or to `between`.
 * Returns the wall-clock each phase has to itself, and the stretches no phase covers
 * @param runs the runs to lay out
 * @param span the first and last moment to cover
 */
export function partition(runs: Resolved[], span: Span): { exclusive: Map<string, number>; holes: Span[]; } {
  const points = [...new Set([span[0], span[1], ...runs.flatMap((run) => [run.from, run.end])].filter((at) => at >= span[0] && at <= span[1]))].sort((a, b) => a - b);
  const exclusive: Map<string, number> = new Map();
  const holes: Span[] = [];
  for (let pointIndex = 0; pointIndex + 1 < points.length; pointIndex += 1) attribute([points[pointIndex], points[pointIndex + 1]], runs, { exclusive, holes });
  return { exclusive, holes: normalize(holes) };
}

/** The stretch from `from` to `to` added to the phase of `runs` that has it, in `exclusive`, or to `holes` when none does. */
function attribute([from, to]: Span, runs: Resolved[], { exclusive, holes }: { exclusive: Map<string, number>; holes: Span[]; }) {
  const owner = primaryAt(runs.filter((run) => run.end > run.from), from);
  exclusive.set(owner?.phase ?? BETWEEN, (exclusive.get(owner?.phase ?? BETWEEN) ?? 0) + (to - from));
  if (!owner) holes.push([from, to]);
}

/**
 * The run that began last of those running at `at` (`from <= at < end`, or an empty one at `at`), or `null`.
 * @param runs the runs to search
 */
export function primaryAt(runs: Resolved[], at: number) {
  const running = runs.filter((run) => run.from <= at && (at < run.end || (run.from === run.end && at === run.end)));
  return running.sort((a, b) => b.from - a.from || PHASES.indexOf(b.phase) - PHASES.indexOf(a.phase))[0] ?? null;
}

export function betweenRuns(runs: Resolved[], holes: Span[], held: { working: Span[]; sources: WaitSource[]; }): Run[] {
  return holes.map(([from, to]) => {
    const before = runs.filter((run) => run.end <= from).sort((a, b) => b.end - a.end)[0];
    const after = runs.filter((run) => run.from >= to).sort((a, b) => a.from - b.from)[0];
    return runOf({ phase: BETWEEN, label: `after ${before?.phase ?? "the start"}, before ${after?.phase ?? "the end"}`, from, to, end: to, state: "ended" }, held);
  });
}

export function runOf(run: Resolved, held: { working: Span[]; sources: WaitSource[]; }): Run {
  return { ...run, ...classify([run.from, run.end], held), wallClockMs: run.end - run.from };
}
