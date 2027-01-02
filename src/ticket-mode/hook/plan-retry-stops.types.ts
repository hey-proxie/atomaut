import type { OtherTicketFolder } from "../board-view/file-holds/other-ticket-folder.types.ts";
import type { StopIo } from "./stop-types.types.ts";

export type RetryCall = Readonly<{ ticketDir: string; given: string; retried: string; mtime: number; io: StopIo }>;

/** Where a planning run's findings are given and retried, for a retry that is due. */
export type RetryPaths = Readonly<{ given: string; retried: string }>;

/** A plan folder's missing findings and unanswered sibling leftovers, by the ticket's key. */
export type PlanMiss = { key: string; planDir: string; missing: readonly string[]; siblings?: string };

/** A ticket's plan folder, by the ticket's key. */
export type PlanRef = Readonly<{ key: string; planDir: string }>;

/** A ticket's plan folder with the paths its plan claims and the other ticket folders it names. */
export type PlanClaim = { key: string; planDir: string; paths: string[]; others: OtherTicketFolder[] };
