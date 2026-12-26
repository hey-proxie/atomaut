import type { FakeClock } from "../fixtures/fake-clock.ts";

/** The options of one tick: its budget in milliseconds, unless the tick is left to the constant, and the clock it is read from. */
export type TickBudgetOptions = { budgetMs?: number; clock: FakeClock };
