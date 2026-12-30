import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { CycleEdge } from "../queue/waits/queue-cycle.types.ts";

/** What the planner reads of a wait cycle: the board's sentence for it, its blocker relations, and each of its tickets as the board holds them. */
export type CycleFacts = Readonly<{ sentence: string; edges: readonly CycleEdge[]; tickets: readonly Ticket[] }>;

/** What the cycle brief is written from: the seat's ticket, its folder facts and its notes and connectors. */
export type CycleBriefInput = Readonly<{ seat: Ticket; ticketDir: string; facts: CycleFacts; notes?: string; connectors?: readonly string[] }>;
