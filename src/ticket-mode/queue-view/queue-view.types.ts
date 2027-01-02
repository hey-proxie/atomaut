// @ts-check
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { Written } from "../after-merge/follow-up.types.ts";
import type { StartPlace } from "../board-view/view-types-and-filters.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import type { ReadBoard } from "../read-routes.types.ts";
import type { TicketCheck } from "./board-view.types.ts";
import type { QueueListEntry } from "./queue-view.ts";

/** What a list draws of a run's ticket. The description and the rest of its text are in the run's full read. */
export type ListTicket = Pick<Ticket, "key" | "title" | "url" | "branch">;

/** A run in full, as its own page reads it: the list's fields, and whichever of the rest the board holds. A list entry is one, so a page can draw from the list until the full read answers. */
export type RunDetailEntry = Omit<QueueListEntry, "ticket"> & Readonly<Partial<Omit<Entry, keyof QueueListEntry | "ticket">> & { ticket: ListTicket & Partial<Ticket> }>;

/** A run's page apart from its checks: the run in full, its log, oldest event first, and why its checks cannot be read. */
type RunInFull = Readonly<{ entry: RunDetailEntry; runLog: readonly RunEvent[]; afterMergeUnreadable?: string }>;

/** What `GET /api/queue/<key>` answers: the run's page and the ticket's After-merge checks of every runner as written (A11-302; absent on an instance from before). */
export type QueueEntryView = RunInFull & Readonly<{ afterMergeChecks?: readonly Written<TicketCheck>[] }>;

/** A run's page as a reader holds it: the checks with each follow-up read (`followUpRead`). */
export type HeldEntryView = RunInFull & Readonly<{ afterMergeChecks?: readonly TicketCheck[] }>;

export type ViewBoard = Pick<ReadBoard, "store" | "pool" | "update" | "settings" | "now">;

/** The repository hold a queued run's card is sent, when its repository is held. */
export type RepositoryHoldField = { repoHold?: { repo: string; reason: string } };

/** The keys of the other runs a queued run is being re-reviewed with, when it is. */
export type RereviewingField = { rereviewing?: readonly string[] };

/** The lines of the pull requests of a run whose reviewer has long been refused, by address, when it has any. */
export type NoReviewerField = { noReviewer?: Readonly<Record<string, string>> };

/** The start place a queued run has, when it has one. */
export type StartPlaceField = { startPlace?: StartPlace };

/** The options a test's read is given: whether the body is packed. */
export type PackedOptions = { packed?: boolean };

/** What a test's read of a board path answers: the status, its encoding, the bytes on the wire, and the body. */
export type ReadResult = { status: number; encoding: string | undefined; wireBytes: number; body: string };

/** The part of a queue entry a test reads to tell whether it holds its paths: its phase, and its tracker state, when it has one. */
export type HoldsPathsEntry = { phase: string; trackerState?: string };

