import type { Picked } from "./route-shapes.types.ts";

/** The bounds a pick must reach: the probability it needs, and the sentence that says which rule set it. */
export type ThresholdRule = { needed: number; rule: string };

/** The route question's bracket as it is read back from an outcome line: the picked answer, and the route that ran. */
export type PickedOutcome = Picked & { ran: string };
