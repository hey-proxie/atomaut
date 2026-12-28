import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { Board } from "./board-types.types.ts";

/** A queue route's answer when it refuses: the status and the sentence. */
export type Refusal = Readonly<{ status: number; error: string }>;

/** What {@link refuseTaken} found: the refusal, or null, and the tickets to queue, each the tracker's copy where the check read it again. */
export type TakenCheck = Readonly<{ refusal: Refusal | null; tickets: readonly Ticket[] }>;

/** The parts of the board the queue check reads: its settings, tracker, store, known tickets and claimant. */
export type TakenBoard = Pick<Board, "settings" | "source" | "store" | "known" | "claimant">;

/** The tickets found so far for a queue request, and the keys already seen. */
export type Found = { tickets: Ticket[]; seen: Set<string> };

/** What {@link addFound} is given: the board, what is found so far, the key to add and the parent it is a sub-issue of. */
export type AddFoundGiven = Readonly<{ board: TakenBoard; found: Found; key: string; of?: string }>;

/** A ticket with its claimant, as the tracker says them now. */
export type TicketHolder = Readonly<{ ticket: Ticket; claimant: string | undefined }>;

/** A ticket copy as the tracker reads it, or the refusal when it cannot be read. */
export type TicketCopyRead = Readonly<{ refusal: Refusal } | { ticket: Ticket | null }>;
