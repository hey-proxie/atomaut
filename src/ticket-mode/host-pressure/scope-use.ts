// @ts-check
/**
 * What CPU each scope of the runs' slice used over the last {@link SCOPE_WINDOW_MS} (HEY-446). PURE, but for what {@link scopeWatch} remembers.
 *
 * A SCOPE'S THROTTLED SHARE (HEY-501) is the part of its quota periods it was stopped in over the same window. A scope that appears after the first look was born since the last one, so its first reading counts from nothing:
 * the scopes of a break check's runs often live for one look only.
 *
 * A RUN MOSTLY WAITS FOR THE MODEL, so it holds what it uses and not a core for being live (`jobserver/run-cores.ts`). One reading of `cpu.stat` counts CPU time since the scope began, so a scope has no figure until it has been seen twice.
 */
import type { ScopeSample } from "./sample.types.ts";
import type { CpuAt, LatestCpu, WatchScopes } from "./scope-use.types.ts";

export const SCOPE_WINDOW_MS = 30_000;

/** The quota periods of a scope that has just been made. */
const AT_BIRTH = { periods: 0, throttled: 0 };

const USEC_PER_MS = 1000;

/** A watch over the scopes: given each sample as it is read, it answers the sample with the `cores` each scope used within {@link SCOPE_WINDOW_MS}. A scope that is gone is forgotten, and a counter that went down starts again. */
export function scopeWatch(): WatchScopes {
  let history: ReadonlyMap<string, readonly Readonly<CpuAt>[]> = new Map();
  let hasLooked = false;
  return (sample) => {
    const born = new Set(hasLooked ? sample.scopes.map(({ scope }) => scope).filter((scope) => !history.has(scope)) : []);
    hasLooked = true;
    history = new Map(sample.scopes.map((each) => [each.scope, recentWith(history.get(each.scope) ?? [], { at: sample.at, ...countersOf(each) })]));
    return { ...sample, scopes: sample.scopes.map((each) => figured(each, history.get(each.scope)!, born)) };
  };
}

/** `scope` with the figures its `readings` give; one of those `born` since the last look counts its periods from nothing. PURE. */
function figured(scope: ScopeSample, readings: readonly Readonly<CpuAt>[], born: ReadonlySet<string>): ScopeSample {
  const since = born.has(scope.scope) ? [{ ...AT_BIRTH, at: 0, cpuUsec: 0 }, ...readings] : readings;
  return withThrottled(withCores(scope, readings), since);
}

/** The counters of a scope that are kept between looks: its `cpuUsec`, and its `periods` and those `throttled` where it has them. PURE. */
const countersOf = ({ cpuUsec, periods, throttled }: ScopeSample): Omit<LatestCpu, "at"> => ({ cpuUsec, ...(periods === undefined || throttled === undefined ? {} : { periods, throttled }) });

/** `scope` with the part of the periods over its `readings` that it was throttled in, or as it is when no period passed. PURE. */
function withThrottled(scope: ScopeSample, readings: readonly Readonly<CpuAt>[]): ScopeSample {
  const first = readings[0];
  const last = readings.at(-1);
  const periods = (last?.periods ?? 0) - (first?.periods ?? 0);
  return periods > 0 ? { ...scope, throttledShare: ((last?.throttled ?? 0) - (first?.throttled ?? 0)) / periods } : scope;
}

/** The readings of `kept` still within the window of the `latest` one, then it (`cpuUsec` read `at` a time): none when its counter cannot be read, and only it when the counter went down. PURE. */
function recentWith(kept: readonly Readonly<CpuAt>[], { cpuUsec, ...latest }: LatestCpu): readonly Readonly<CpuAt>[] {
  if (cpuUsec === null) return [];
  const last = kept.at(-1);
  const recent = last !== undefined && cpuUsec < last.cpuUsec ? [] : kept.filter((each) => latest.at - each.at <= SCOPE_WINDOW_MS);
  return [...recent, { ...latest, cpuUsec }];
}

/** `scope` with the cores it used over its `readings`, CPU time over wall time, or as it is with fewer than two. PURE. */
function withCores(scope: ScopeSample, readings: readonly Readonly<CpuAt>[]): ScopeSample {
  const first = readings[0];
  const last = readings.at(-1);
  if (first === undefined || last === undefined || last.at <= first.at) return scope;
  return { ...scope, cores: (last.cpuUsec - first.cpuUsec) / ((last.at - first.at) * USEC_PER_MS) };
}
