// @ts-check
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";

/** The ticket, its folder and files, notes and connectors that a stand-off or cap planner round's brief reads. */
export type PlanBriefFiles = Readonly<{ ticket: Ticket; folder: string; dir: string; read: TicketRead; notes: string | undefined; connectors: readonly string[] }>;

/** The ticket, its folder, notes and connectors that a wait cycle's planner round brief reads. */
export type CycleBriefFiles = Readonly<{ ticket: Ticket; dir: string; notes: string | undefined; connectors: readonly string[] }>;
