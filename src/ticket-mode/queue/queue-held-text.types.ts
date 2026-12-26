/** The text of a ticket as the tracker read it: its description, and when it was last updated. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the tracker's ticket answer leaves the time out from a source that does not read it (plugins/contracts/tracker-records.types.ts:34), and the board's read holds null when the tracker does not say (src/ticket-mode/ticket-source/ticket-read.ts:8)
export type TicketTextRead = Readonly<{ description: string; updatedAt?: string | null }>;
