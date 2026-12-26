// @ts-check
/**
 * What CPU each scope of the runs' slice used over the last {@link SCOPE_WINDOW_MS} (HEY-446). PURE, but for what {@link scopeWatch} remembers.
 *
 * A RUN MOSTLY WAITS FOR THE MODEL, so it holds what it uses and not a core for being live (`jobserver/run-cores.ts`). One reading of `cpu.stat` counts CPU time since the scope began, so a scope has no figure until it has been seen twice.
 */
import type { ScopeSample } from "./sample.types.ts";
import type { CpuAt, LatestCpu, WatchScopes } from "./scope-use.types.ts";

export const SCOPE_WINDOW_MS = 30_000;

const USEC_PER_MS = 1000;

/** A watch over the scopes: given each sample as it is read, it answers the sample with the `cores` each scope used within {@link SCOPE_WINDOW_MS}. A scope that is gone is forgotten, and a counter that went down starts again. */
export function scopeWatch(): WatchScopes {
  let history: ReadonlyMap<string, readonly Readonly<CpuAt>[]> = new Map();
  return (sample) => {
    history = new Map(sample.scopes.map(({ scope, cpuUsec }) => [scope, recentWith(history.get(scope) ?? [], { at: sample.at, cpuUsec })]));
    return { ...sample, scopes: sample.scopes.map((each) => withCores(each, history.get(each.scope)!)) };
  };
}

/** The readings of `kept` still within the window of the latest one, then it (`cpuUsec` read `at` a time): none when its counter cannot be read, and only it when the counter went down. PURE. */
function recentWith(kept: readonly Readonly<CpuAt>[], { at, cpuUsec }: LatestCpu): readonly Readonly<CpuAt>[] {
  if (cpuUsec === null) return [];
  const last = kept.at(-1);
  const recent = last !== undefined && cpuUsec < last.cpuUsec ? [] : kept.filter((each) => at - each.at <= SCOPE_WINDOW_MS);
  return [...recent, { at, cpuUsec }];
}

/** `scope` with the cores it used over its `readings`, CPU time over wall time, or as it is with fewer than two. PURE. */
function withCores(scope: ScopeSample, readings: readonly Readonly<CpuAt>[]): ScopeSample {
  const first = readings[0];
  const last = readings.at(-1);
  if (first === undefined || last === undefined || last.at <= first.at) return scope;
  return { ...scope, cores: (last.cpuUsec - first.cpuUsec) / ((last.at - first.at) * USEC_PER_MS) };
}
