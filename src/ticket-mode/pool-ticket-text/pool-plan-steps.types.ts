import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** The request to count the plan steps of one ticket: the pool's context, the pattern of its plan files and the ticket. */
export type PlanStepCountRequest = { context: PoolContext; pattern: RegExp; ticket: Entry["ticket"] };
