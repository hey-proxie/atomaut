// @ts-check
import { createHash } from "node:crypto";

import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { TicketRead } from "./ticket-read.types.ts";

/** The read of `ticket` at `readAt`. PURE. */
export function ticketReadOf(ticket: Pick<Ticket, "description" | "updatedAt">, readAt: number): TicketRead {
  return { updatedAt: ticket.updatedAt ?? null, hash: descriptionHash(ticket.description), description: ticket.description, readAt };
}

/**
 * The sha256 of a description, in hex, with line ends made `\n` and trailing whitespace trimmed, so a tracker that stores `\r\n` or a trailing newline does not make an unchanged description read as
 * changed. Every brief and every plan stamp hashes through this one function. PURE.
 * @param description the ticket's description as the tracker stores it
 */
export function descriptionHash(description: string): string {
  return createHash("sha256").update(description.replaceAll('\r\n', "\n").trimEnd()).digest("hex");
}

/**
 * Whether two readings hold the same description. PURE.
 * The hash, not `updatedAt`, says the text changed: the tracker moves `updatedAt` on every state move and attachment the board itself makes, which would re-plan every ticket the board touches.
 * @param a the first reading
 * @param b the second reading
 */
export const isSameDescription = (a: Pick<TicketRead, "hash">, b: Pick<TicketRead, "hash">): boolean => a.hash === b.hash;
