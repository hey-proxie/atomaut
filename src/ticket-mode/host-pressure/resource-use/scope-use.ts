// @ts-check
/**
 * What CPU each scope of the runs' slice used over the last {@link SCOPE_WINDOW_MS} (HEY-446). PURE, but for what {@link scopeWatch} remembers.
 *
 * A SCOPE'S THROTTLED SHARE (HEY-501) is the part of its quota periods it was stopped in over the same window. A scope that appears after the first look, with no more periods than have passed since the last one, was born since,
 * so its first reading counts from nothing: the scopes of a break check's runs often live for one look only. One with more periods is old and was only missed.
 * The kernel counts no period for an idle scope, so one seen twice with none passed has a share of 0 (HEY-624): no share means not known yet.
 *
 * A RUN MOSTLY WAITS FOR THE MODEL, so it holds what it uses and not a core for being live (`jobserver/booking/run-cores.ts`). One reading of `cpu.stat` counts CPU time since the scope began, so a scope has no figure until it has been seen twice.
 */
import { present } from "../../../lib/present.ts";
import type { HostSample, ScopeSample } from "../sample.types.ts";
import type { CpuAt, LatestCpu, Periods, WatchScopes } from "./scope-use.types.ts";

export const SCOPE_WINDOW_MS = 30_000;

/** The quota periods of a scope that has just been made. */
const AT_BIRTH = { periods: 0, throttled: 0 };

/** How long one quota period is: the kernel's default, which no scope here changes. */
const PERIOD_MS = 100;

const USEC_PER_MS = 1000;

/** A watch over the scopes: given each sample as it is read, it answers the sample with the `cores` each scope used within {@link SCOPE_WINDOW_MS}. A scope that is gone is forgotten, and a counter that went down starts again. */
export function scopeWatch(): WatchScopes {
  let history: ReadonlyMap<string, readonly Readonly<CpuAt>[]> = new Map();
  let lookedAt: number | null = null;
  return (sample) => {
    const born = bornSince(sample, lookedAt, history);
    lookedAt = sample.at;
    history = new Map(sample.scopes.map((each) => [each.scope, recentWith(history.get(each.scope) ?? [], { at: sample.at, ...countersOf(each) })]));
    return { ...sample, scopes: sample.scopes.map((each) => figured(each, present(history.get(each.scope), "the readings of a sampled scope"), born)) };
  };
}

/** The `scopes` of a sample read `at` a time that were made since the look at `lookedAt`: none before there was one, and none that `history` holds or that has counted more periods than have passed. PURE. */
function bornSince({ at, scopes }: HostSample, lookedAt: number | null, history: ReadonlyMap<string, unknown>): ReadonlySet<string> {
  if (lookedAt === null) return new Set();
  const most = (at - lookedAt) / PERIOD_MS + 1;
  return new Set(scopes.filter(({ scope, periods = 0 }) => !history.has(scope) && periods <= most).map(({ scope }) => scope));
}

/** `scope` with the figures its `readings` give; one of those `born` since the last look counts its periods from nothing. PURE. */
function figured(scope: ScopeSample, readings: readonly Readonly<CpuAt>[], born: ReadonlySet<string>): ScopeSample {
  const since = born.has(scope.scope) ? [AT_BIRTH, ...readings] : readings;
  return withThrottled(withCores(scope, readings), since);
}

/** The counters of a scope that are kept between looks: its `cpuUsec`, and its `periods` and those `throttled` where it has them. PURE. */
const countersOf = ({ cpuUsec, periods, throttled }: ScopeSample): Omit<LatestCpu, "at"> => ({ cpuUsec, ...(!(periods === undefined || throttled === undefined) && { periods, throttled }) });

/** `scope` with the part of the periods over its `readings` that it was throttled in, 0 when none passed, or as it is with fewer than two readings, no latest count or a count that went down. PURE. */
function withThrottled(scope: ScopeSample, readings: readonly Readonly<Periods>[]): ScopeSample {
  const first = readings[0];
  const last = readings.at(-1);
  if (readings.length < 2 || last?.periods === undefined) return scope;
  const periods = last.periods - (first?.periods ?? 0);
  if (periods < 0) return scope;
  return { ...scope, throttledShare: periods === 0 ? 0 : ((last.throttled ?? 0) - (first?.throttled ?? 0)) / periods };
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
