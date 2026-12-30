import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { ClosedTicket } from "../../../plugins/contracts/tracker-records.types.ts";
import type { Offering } from "../../../plugins/has-features.types.ts";
import type { ChecksFile } from "../../after-merge/checks.ts";
import type { ArchiveWaits, Split,TrackerUpkeep } from "../index.types.ts";
import type { ArchivingContext } from "../sweep.types.ts";

/** A board that archives, whose tracker can tell its tickets' pull requests. */
export type PullTellingContext = ArchivingContext & Readonly<{ source: Offering<TicketSource, "pullStates"> }>;

export /** What a pass's line says: what it archived of the `old` ones, the last `count` with the `waits` it put in force, and, of a pressed tracker, the `split` it found. */
type PassReport = Readonly<{ archived: number; old: number; count: Pick<TrackerUpkeep, "active" | "limit">; waits: ArchiveWaits; split?: Split }>;

export /** The closed tickets of a pass: those old enough, when the pass ran (`at`), and the `waits` in force. */
type OldEnough = Readonly<{ closed: readonly ClosedTicket[]; at: number; waits: ArchiveWaits }>;

export /** The tickets chosen to archive, oldest first, and the After-merge checks they were chosen by. */
type Chosen = Readonly<{ tickets: readonly ClosedTicket[]; checks: ChecksFile }>;

/** A closed ticket with the After-merge checks it was chosen by. */
export type ClosedTicketChecks = { ticket: ClosedTicket; checks: ChecksFile };
