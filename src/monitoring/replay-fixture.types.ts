import type { LINE_EVENTS } from "./replay-fixture.ts";

/** One made-up journal line, in the shape Vector sends it. */
export interface Line {
  timestamp: string;
  message: string;
  host: string;
  unit: string;
  event: (typeof LINE_EVENTS)[number];
  level: "info" | "error";
}

/** The host and unit a line is written by. */
export interface Unit {
  host: string;
  unit: string;
}

/** `count` times spread evenly over the `span` milliseconds that end `before` milliseconds before `now`. */
export interface Spread {
  now: number;
  count: number;
  span: number;
  before?: number;
}

/** A unit, with the time `now` that its lines are spread over. */
export type UnitNow = Unit & { now: number };

/** How often a one-shot unit failed, and how often it also succeeded, in the day before `now`. */
export type OneShotCounts = { failures: number; successes?: number };
