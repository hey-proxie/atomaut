import type { TicketTextRead } from "../../ticket-mode/board-routes/tracker-read-route.types.ts";
import type { EntryRead } from "../board/board-reads.types.ts";

/** What one key answered: its run, the tracker's ticket, or why neither was read. */
export type KeyRead = Readonly<{ key: string; run?: EntryRead; ticket?: TicketTextRead; error?: string }>;

/** One record of the keys read, as the test parses it: the key, and the run, ticket or error it was read with. */
export type KeyReadRecord = { key: string; run?: unknown; ticket?: unknown; error?: string };
