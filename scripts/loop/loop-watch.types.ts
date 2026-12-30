import type { BlockingSite } from "../../src/ticket-mode/instance-health/blocking-ledger.types.ts";
import type { LoopReading } from "../../src/ticket-mode/instance-health/loop-delay.types.ts";

/** What `/api/health` answers, from this release's instance (`board` only) or a later one's (`requests` beside it). */
export type Health = Readonly<{ loop: Readonly<{ requests?: LoopReading; board?: LoopReading }>; blocking?: readonly BlockingSite[] }>;

/** One look at the instance: each timed read's ms (null when it got no answer), and its health, or null when it gave none. */
export type Sample = Readonly<{ at: number; reads: Readonly<Record<string, number | null>>; health: Health | null }>;

/** What the samples come to: the looks, the worst p99 the board showed, the worst read, the reads that got no answer, the blocking sites and whether it passed. */
export type Summary = Readonly<{
  samples: number;
  /** The worst p99 the board's line showed, in ms, or null when no health was read. */
  worstShownP99Ms: number | null;
  worstRead: Readonly<{ route: string; ms: number }> | null;
  /** Reads that got no answer. */
  unanswered: number;
  blocking: readonly BlockingSite[];
  pass: boolean;
}>;

/** One read that got an answer: how long it took in ms, whether its status was OK, and its body. */
export type TimedAnswer = Readonly<{ ms: number; ok: boolean; body: string }>;
