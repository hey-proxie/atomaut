import type { Person } from "../../../src/ticket-mode/ticket-picking/assignee-filter.types.ts";
import type { Match } from "./search-model.types.ts";

/** A ticket opened from the palette, and where the person was before: what the Tickets page ticks, says in its banner, and goes back to. */
export type Handoff = Readonly<{
  key: string;
  project: string | null;
  assignee: Person | null;
  /** The project and Assignee scope in effect before the jump, and what the scope is called on the page. */
  fromProject: string | null;
  fromScope: string;
  fromScopeName: string;
  /** When the handoff stops counting, in ms since the epoch. */
  expires: number;
}>;

/**
 * What the Tickets page finds handed over: nothing (none kept, or one that expired), a ticket, the reason what is kept cannot be read, or that the browser refuses its storage. Refused storage
 * is told apart from an unreadable handoff: no handoff can have been written there, and the palette said so when its write was refused.
 */
export type HandoffRead = Readonly<{ kind: "none" }> | Readonly<{ kind: "refused" }> | Readonly<{ kind: "handoff"; handoff: Handoff }> | Readonly<{ kind: "unreadable"; reason: string }>;

/** The tickets recently opened from the palette, newest first, and why the list kept could not be read (or null): any row it could read is still listed. */
export type Recent = Readonly<{ matches: Match[]; unreadable: string | null }>;
