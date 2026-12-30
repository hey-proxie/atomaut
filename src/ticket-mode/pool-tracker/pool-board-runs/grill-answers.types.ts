import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { WriterRun } from "../../queue/queue-entries-and-outcomes.ts";

/** Ends a new-ticket run failed, for the reason given in words. */
export type EndRun = (context: PoolContext, run: WriterRun, failure: string) => void;

/** The answers a grill run wrote for a ticket, with the ticket as it reads now and the sections it still needs. */
export type GrillAnswers = Readonly<{ key: string; fresh: Ticket; needed: readonly string[]; answers: string; end: EndRun }>;
