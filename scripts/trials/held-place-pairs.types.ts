import type { HeldEntry } from "../../src/ticket-mode/board-filing/held/held.types.ts";

/** What the script read: the findings to compare, and how many held findings it had no text for. */
export type Compared = Readonly<{ entries: readonly HeldEntry[]; unread: number }>;
