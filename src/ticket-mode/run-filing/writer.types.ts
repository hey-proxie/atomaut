import type { MigrationEntry, VerifyOutcome } from "../after-merge/verify.types.ts";
import type { HereOutcome } from "../check-here/check-here.types.ts";
import type { WrittenTicket } from "./tickets.types.ts";
/** How a writer run's outcome file says it ended: the keys it created, for a run that cannot finish or found nothing to file why, or, for a Grill run, the ticket it answered. */
export type WriterOutcome = Readonly<{ kind: "created"; created: readonly string[] }
  | { kind: "tickets"; tickets: readonly WrittenTicket[]; created: readonly string[] }
  | { kind: "needs-human"; reason: string; created: readonly string[] }
  | { kind: "decided"; ticket: string; created: readonly string[] }
  | { kind: "nothing-to-file"; reason: string; tickets: readonly string[]; created: readonly string[] }
  | { kind: "verified"; verdict: VerifyOutcome; created: readonly string[] }
  | { kind: "migrated"; entries: readonly MigrationEntry[]; created: readonly string[] }
  | { kind: "here"; outcome: HereOutcome; created: readonly string[] }>;

/** A ticket a creation made: its key, and the UUID the answer gave it, which the attach tools name a ticket by. */
export type CreatedTicket = Readonly<{ identifier: string; id?: string }>;

/** What a parsed JSON text is held in: its value, of any shape. */
export type JsonValueBox = { value: unknown };

/** Reads the text of a file at a path. */
export type FileRead = (path: string) => string;
