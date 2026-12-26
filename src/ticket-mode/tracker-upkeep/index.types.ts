import type { ChecksFile } from "../after-merge/checks.ts";
import type { Refusal, ClosedAt } from "./state.types.ts";
/**
 * What the board knows of the closed tickets: the keys with an open pull request, the keys the board still needs for its own reasons (a run on the board that is not settled, a board-reliability watch that may still reopen
 * the ticket), the After-merge checks, and the waits in force.
 */
export type ArchiveFacts = Readonly<{ openPulls: ReadonlySet<string>; kept: ReadonlySet<string>; checks: ChecksFile; waits: ArchiveWaits }>;

/** How long a closed ticket waits before it is archived, in ms, by how it closed, and whether the tracker was pressed when they were read. */
export type ArchiveWaits = Readonly<{ done: number; canceled: number; pressed: boolean }>;

/** What the last archive pass of a pressed tracker found (HEY-293): the tickets then open, the closed ones, and the closed ones it kept. */
export type Split = Readonly<{ open: number; closed: number; kept: number }>;

/**
 * What the upkeep recorded: when it last counted (ms, null before the first count), how many tickets the tracker held then and its plan's limit (null for none, or before the first count), when the last archive pass ran
 * (ms, null before the first), the refusal of a new ticket, while it stands, and `markPass`, the archive pass the count's reaching the warning mark asks for (HEY-273): `due` until a pass runs, then `done` until a count asks for it again or falls far enough to disarm it (HEY-293).
 * `lastArchived` is how many tickets the last pass archived, and `split` what it found, while the tracker is pressed. `queued` is how many requests went to the ticket writer since the last count: their tickets are not filed yet.
 * `recentlyArchived` is when each ticket the board archived in the last 7 days had closed (HEY-293): the tracker no longer lists it as closed, and it may still cover a filing.
 */
export type TrackerUpkeep = Readonly<{ countedAt: number | null; active: number | null; limit: number | null; archivedAt: number | null; refused?: Refusal; markPass?: MarkPass; lastArchived?: number; split?: Split; queued?: number; recentlyArchived?: ClosedAt }>;

/** Where the archive pass that the warning mark asks for stands. */
export type MarkPass = "due" | "done";
