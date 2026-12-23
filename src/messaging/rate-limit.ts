// @ts-check

const MS_PER_SECOND = 1000;
const HOUR_MS = 3_600_000;

export const DEFAULT_RATE = Object.freeze({ ratePerSecond: 1, burst: 3, hourlyCap: 12, windowMs: HOUR_MS });

/**
 * A token bucket spends a token on every attempt, because it exists to stop a failing provider being hammered. The hourly count is of delivered messages, not attempts: a provider that is down must not use up the hour's allowance on attempts that reached nobody.
 * `tryAcquire` names which refusal fired, since `rate` is a wait of seconds (the event stays unsent and the next tick retries it) and `hourly-cap` is a wait of up to an hour (so the event is held for the digest).
 * An option the caller passes as `undefined` (a provider that declares no `ratePerSecond`) means "use the default": a plain spread would overwrite the default with `undefined`, turn the bucket's arithmetic into NaN and let everything through.
 * @param need the limiter's clock and limits
 * @param need.now the clock, injected so a test spends no real time
 * @param need.ratePerSecond the refill rate, if the caller gives one
 * @param need.burst the bucket's size, if the caller gives one
 * @param need.hourlyCap the most delivered messages an hour, if the caller gives one
 * @param need.windowMs the length of the hour, if the caller gives one
 */
export function createRateLimiter({ now, ...overrides }: { now: () => number; ratePerSecond?: number; burst?: number; hourlyCap?: number; windowMs?: number; }): {
    tryAcquire: () => { ok: true; } | { ok: false; reason: "rate" | "hourly-cap"; };
    noteDelivered: (at?: number) => void; hasHourlyRoom: () => boolean;
} {
  const defined = Object.fromEntries(Object.entries(overrides).filter(([, value]) => value !== undefined));
  const { ratePerSecond, burst, hourlyCap, windowMs } = { ...DEFAULT_RATE, ...defined };
    let tokens: number = burst;
  let refilledAt = now();
    let delivered: number[] = [];

  const refill = () => {
    const at = now();
    tokens = Math.min(burst, tokens + ((at - refilledAt) / MS_PER_SECOND) * ratePerSecond);
    refilledAt = at;
  };
  const prune = () => {
    const horizon = now() - windowMs;
    delivered = delivered.filter((at) => at > horizon);
  };
  const hasHourlyRoom = () => {
    prune();
    return delivered.length < hourlyCap;
  };

  return {
    hasHourlyRoom,
    tryAcquire() {
      if (!hasHourlyRoom()) return { ok: false, reason: "hourly-cap" };
      refill();
      if (tokens < 1) return { ok: false, reason: "rate" };
      tokens -= 1;
      return { ok: true };
    },
    noteDelivered(at = now()) {
      delivered.push(at);
    },
  };
}
