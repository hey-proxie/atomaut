import type { CycleDecision } from "../../queue/waits/queue-cycle.types.ts";

/** What settling the planner's round for a wait cycle decided: the relation it broke, or the words that say why none can be taken. */
export type CycleSettled = Readonly<{ decided: CycleDecision } | { refused: string }>;
