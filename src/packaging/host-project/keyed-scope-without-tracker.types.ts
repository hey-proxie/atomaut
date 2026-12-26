import type { scopeTick } from "../../work-gate/tick/tick-decisions-and-flags.ts";

/** The readings a scope tick takes, as the tests pass them in. */
export type TickReadings = NonNullable<NonNullable<Parameters<typeof scopeTick>[1]>["readings"]>;

/** An order a scope tick raises, read by its cause and its prompt. */
export interface CauseOrder {
  cause: string;
  causeKey: string;
  prompt: string;
}
