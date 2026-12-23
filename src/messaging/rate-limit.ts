// @ts-check

const MS_PER_SECOND = 1000;
const HOUR_MS = 3_600_000;

export const DEFAULT_RATE = Object.freeze({ ratePerSecond: 1, burst: 3, hourlyCap: 12, windowMs: HOUR_MS });

type LimiterOptions = { now: () => number; ratePerSecond?: number; burst?: number; hourlyCap?: number; windowMs?: number; };
type RateLimiter = {
  tryAcquire: () => { ok: true; } | { ok: false; reason: "rate" | "hourly-cap"; };
  noteDelivered: (at?: number) => void; hasHourlyRoom: () => boolean;
};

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
export function createRateLimiter({ now, ...overrides }: LimiterOptions): RateLimiter {
  const defined = Object.fromEntries(Object.entries(overrides).filter(([, value]) => value !== undefined));
  const { ratePerSecond, burst, hourlyCap, windowMs } = { ...DEFAULT_RATE, ...defined };
  const trySpend = createTokenBucket({ now, ratePerSecond, burst });
  const { hasHourlyRoom, noteDelivered } = createHourlyWindow({ now, hourlyCap, windowMs });
  return {
    hasHourlyRoom,
    tryAcquire: () => acquire(hasHourlyRoom, trySpend),
    noteDelivered,
  };
}

function acquire(hasHourlyRoom: () => boolean, trySpend: () => boolean): ReturnType<RateLimiter["tryAcquire"]> {
  if (!hasHourlyRoom()) return { ok: false, reason: "hourly-cap" };
  return trySpend() ? { ok: true } : { ok: false, reason: "rate" };
}

type Bucket = { tokens: number; refilledAt: number; };
type Refill = { now: () => number; ratePerSecond: number; burst: number; };

function createTokenBucket(limits: Refill): () => boolean {
  let bucket: Bucket = { tokens: limits.burst, refilledAt: limits.now() };
  return () => {
    bucket = refilled(bucket, limits);
    if (bucket.tokens < 1) return false;
    bucket = { ...bucket, tokens: bucket.tokens - 1 };
    return true;
  };
}

function refilled({ tokens, refilledAt }: Bucket, { now, ratePerSecond, burst }: Refill): Bucket {
  const at = now();
  return { tokens: Math.min(burst, tokens + ((at - refilledAt) / MS_PER_SECOND) * ratePerSecond), refilledAt: at };
}

function createHourlyWindow({ now, hourlyCap, windowMs }: { now: () => number; hourlyCap: number; windowMs: number; }) {
  let delivered: number[] = [];
  const prune = () => { delivered = delivered.filter(isAfter(now() - windowMs)); };
  const hasHourlyRoom = () => {
    prune();
    return delivered.length < hourlyCap;
  };
  const noteDelivered = (at = now()) => {
    delivered.push(at);
  };
  return { hasHourlyRoom, noteDelivered };
}

function isAfter(horizon: number): (at: number) => boolean {
  return (at) => at > horizon;
}
