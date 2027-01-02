import type { HeldCounts } from "../../ticket-mode/board-filing/into-ticket/into-ticket.types.ts";
import type { FilingsView } from "../../ticket-mode/board-filing/route.types.ts";
import type { TriageSeen } from "../../ticket-mode/triage/board/seen/seen.types.ts";

/** What `check_in`'s record holds of the filings: how many are held, and what triage did. */
export type FindingsTold = Readonly<{ heldFindings: HeldCounts | null; triage: TriageSeen | null }>;

/** What `GET /api/filings` answered `check_in`, and why it did not. */
export type FilingsRead = Readonly<{ value: FilingsView | null; failure: string | null }>;
