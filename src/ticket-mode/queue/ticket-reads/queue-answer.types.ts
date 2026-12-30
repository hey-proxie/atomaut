/** When a person's answer came after an automatic one, and whether it overruled that answer or closed the question. */
export type AfterAutoOutcome = { now: number; how: "overruled" | "closed" };
