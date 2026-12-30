import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { ProposedEdit } from "../queue/queue-entries-and-outcomes.ts";
import type { EditOutcome } from "./index.types.ts";

/** A worker's proposed edit to its ticket's text, with the outcome it came with. */
export type ProposedEditOutcome = Readonly<{ outcome: EditOutcome; edit: ProposedEdit }>;

/** A proposed edit ready to settle: its outcome, the edit, the ticket's key, the ticket as read, and the failure of the read. */
export type SettledEdit = Readonly<{ outcome: EditOutcome; edit: ProposedEdit; key: string; base: Ticket | null; failure: ReadFailure | null }>;

/** The failure of a tracker read, with the error it threw. */
export type ReadFailure = Readonly<{ err: unknown }>;

/** A ticket as the tracker read it once, or the failure of the read. */
export type TicketOnce = Readonly<{ base: Ticket | null; failure: ReadFailure | null }>;
