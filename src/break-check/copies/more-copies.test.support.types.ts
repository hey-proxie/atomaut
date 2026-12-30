/** The shapes of the made-up trial of `more-copies.test.ts`. */
import type { Offering } from "../../plugins/has-features.types.ts";

/** What a made-up copy does with each millisecond: the CPU time it takes and the time it stalls, as shares of one core. */
export type Behaviour = Readonly<{ cpu: number; stall: number }>;

/** A made-up trial: what each copy does, and whether the copies are looked at. */
export type MadeUpTrial = Readonly<{ copy: (quota: number) => Behaviour; isLooked: boolean; faults?: number }>;

/** A run that ends at `at` on the made-up clock. */
export type Pending = Readonly<{ at: number; done: () => void }>;

/** The made-up host of a trial: its clock and the timer of the looks, the copies running and the runs that have yet to end, and what was said. */
export type MadeUpHost = {
  now: number;
  nextLook: number;
  look?: (() => void) | undefined;
  running: Map<string, Readonly<{ since: number; quota: number }>>;
  pending: Pending[];
  said: string[];
  count: number;
  most: number;
};

/** A made-up host whose copies are looked at: its timer is set. */
export type LookedAtHost = Offering<MadeUpHost, "look">;

/** Whether a made-up trial has ended. */
export type Ending = { isDone: boolean };
