import type { ConfigView, TicketView } from "../../api/types.ts";
import type { Poll } from "../../api/use-poll.types.ts";
import type { ScopeReads } from "../use-scope-reads.types.ts";

/** The reads of the tickets and the config, which the tickets are shown with. */
type TicketPolls = Readonly<{ ticketsRead: Poll<TicketView[]>; config: Poll<ConfigView> }>;

/** The inputs of the tickets the shell shows: the polls, the scope it reads, and whether the scope was refused. */
export type TicketsOfInputs = Readonly<{ polls: TicketPolls; reads: ScopeReads; scope: string; refusalSentence: string | null }>;
