import type { LinkKind } from "../../contracts/tracker-records.ts";
import type { PullState, Ticket, TicketComment } from "../../contracts/tracker-records.types.ts";

/** A relation `link` recorded (contract 1.10): from the ticket it was asked on, to the other, of a kind. */
export type FakeRelation = Readonly<{ key: string; other: string; kind: LinkKind }>;

/** Who moved a ticket into its completed state, and the state it left (A11-178): what the fake's `undoAutomaticCompletion` reads, as the tracker's history is read. */
export type Completion = { by: "integration" | "person"; from: string; fromType: string };

/** A ticket as the fake holds it: the board's ticket, with the state type the tracker would name and the relations the fake records. */
export type Held = {
  ticket: Ticket; statusType: string; blockedBy: string[]; pulls: Record<string, PullState>; titles: Record<string, string>; files: { name: string; text: string }[]; discussion: TicketComment[]; claimant?: string; completion?: Completion;
  /** Whether `archive` archived it (contract 1.11): it leaves the count, and is still read by key. */
  archived?: boolean;
  /** When it closed (ms), as `closeAt` set it. A ticket closed otherwise closed at the fake's epoch. */
  closedAt?: number;
};
export type Tickets = Map<string, Held>;
