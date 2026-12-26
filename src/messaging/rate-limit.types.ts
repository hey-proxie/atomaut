/** A question asked before a send: whether it may go now. */
export type SendGate = () => boolean;

/** Options of the rate limiter: a clock, and the limits a caller may override. */
export type LimiterOptions = { now: () => number; ratePerSecond?: number; burst?: number; hourlyCap?: number; windowMs?: number };

/** The rate limiter: a token-bucket attempt check, the hourly room check and the record of a delivery. */
export type RateLimiter = {
  tryAcquire: () => { ok: true } | { ok: false; reason: "rate" | "hourly-cap" };
  noteDelivered: (at?: number) => void;
  hasHourlyRoom: () => boolean;
};

/** The state of one token bucket: its tokens left and the time they were last refilled. */
export type Bucket = { tokens: number; refilledAt: number };

/** What a token bucket refills by: the clock and the rate and size of the bucket. */
export type Refill = { now: () => number; ratePerSecond: number; burst: number };

/** The hourly window of delivered messages: the clock, the cap and the length of the window. */
export type HourlyWindow = { now: () => number; hourlyCap: number; windowMs: number };

/** Whether a time is after the horizon it was made for. */
export type AfterHorizon = (at: number) => boolean;
