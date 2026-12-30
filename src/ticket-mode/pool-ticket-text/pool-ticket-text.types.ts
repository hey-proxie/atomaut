import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";

/** The request to tell a live run that its ticket changed: the pool's context, the run, the text it was briefed with and the text now. */
export type PromptChange = { context: PoolContext; entry: Entry; before: TicketRead; read: TicketRead };

/** The context of a pool whose tracker can detach a plan, so a stale plan can be written again. */
export type ReplanningContext = PoolContext & Readonly<{ source: Offering<TicketSource, "detachPlan"> }>;
