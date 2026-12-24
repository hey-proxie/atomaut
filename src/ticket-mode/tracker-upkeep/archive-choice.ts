// @ts-check
/**
 * Which closed tickets the board archives (A11-535). A ticket is archived once nothing on the board or in the tracker still needs it: no open sub-issue, no open pull request, no run on the board that is not settled,
 * no board-reliability watch that may still reopen it, and every After-merge check of it passed or superseded, or none at all. It also has to have been closed long enough: some days, or, on a pressed tracker with no
 * open ticket related to it, an hour (HEY-293). PURE.
 */
import type { ChecksFile } from "../after-merge/checks.ts";
import type { ClosedTicket } from "../ticket-source/source.ts";
import type { TrackerUpkeep } from "./state.ts";

/** How many days after it closed a ticket is archived: the longest window an After-merge check is given (`7d`), and what the chairman's archive of 2026-12-05 kept. */
export const ARCHIVE_AFTER_DAYS = 7;
/** The days, in ms. */
export const ARCHIVE_AFTER_MS = ARCHIVE_AFTER_DAYS * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** The share of its limit above which the tracker is pressed (HEY-189): the board then archives closed tickets sooner. */
export const PRESSED_SHARE = 0.85;
/** While the tracker is pressed, the days after which a canceled ticket is archived. */
export const PRESSED_CANCELED_DAYS = 1;
/** While the tracker is pressed, the days after which a completed ticket is archived. */
export const PRESSED_DONE_DAYS = 2;
/** While the tracker is pressed, how long after it closed a ticket no open ticket is related to is archived (HEY-293): its After-merge checks may not be listed yet, and one closed by mistake can be reopened first. */
export const PRESSED_UNRELATED_MS = 60 * 60 * 1000;
/** The most tickets one pass archives, so a backlog costs the tracker a bounded number of calls each pass. */
export const MAX_ARCHIVES_PER_PASS = 50;

/**
 * What the board knows of the closed tickets: the keys with an open pull request, the keys the board still needs for its own reasons (a run on the board that is not settled, a board-reliability watch that may still reopen
 * the ticket), the After-merge checks, and the waits in force.
 */
export type ArchiveFacts = Readonly<{ openPulls: ReadonlySet<string>; kept: ReadonlySet<string>; checks: ChecksFile; waits: ArchiveWaits }>;

/** The checks that leave a ticket archivable once closed: passed, or superseded by another. */
const CLOSED_CHECKS: ReadonlySet<string> = new Set(["passed", "superseded"]);

/** How long a closed ticket waits before it is archived, in ms, by how it closed, and whether the tracker was pressed when they were read. */
export type ArchiveWaits = Readonly<{ done: number; canceled: number; pressed: boolean }>;

/**
 * The waits in force for the tracker's last count, `active` tickets held against its `limit`: the short ones when it holds more than {@link PRESSED_SHARE} of its limit, else {@link ARCHIVE_AFTER_DAYS} for both. A count or a
 * limit that is not known (null) is not pressed. PURE.
 */
export function archiveWaits({ active, limit }: Pick<TrackerUpkeep, "active" | "limit">): ArchiveWaits {
  const pressed = active !== null && limit !== null && active > PRESSED_SHARE * limit;
  return pressed ? { done: PRESSED_DONE_DAYS * DAY_MS, canceled: PRESSED_CANCELED_DAYS * DAY_MS, pressed } : { done: ARCHIVE_AFTER_MS, canceled: ARCHIVE_AFTER_MS, pressed };
}

/** The shorter of the `done` and `canceled` waits: closed tickets older than it are the ones worth reading from the tracker. PURE. */
export const shortestWait = ({ done, canceled }: ArchiveWaits): number => Math.min(done, canceled);

/**
 * The tickets of `closed` to archive this pass at `now`, oldest first, at most {@link MAX_ARCHIVES_PER_PASS}: closed long enough ({@link oldEnough}), with no open sub-issue, and, by `facts`, no open pull request, nothing the
 * board keeps it for, and every check done. PURE.
 */
export function toArchive(closed: readonly ClosedTicket[], facts: ArchiveFacts, now: number): ClosedTicket[] {
  return oldEnough(closed, now, facts.waits)
    .filter(({ key }) => !facts.openPulls.has(key) && !facts.kept.has(key) && checksDone(facts.checks, key))
    .slice(0, MAX_ARCHIVES_PER_PASS);
}

/** The tickets of `closed` with no open sub-issue that closed long enough before `now`, by `waits`: those worth asking the tracker about pull requests for, oldest first. PURE. */
export function oldEnough(closed: readonly ClosedTicket[], now: number, waits: ArchiveWaits): ClosedTicket[] {
  return closed.filter((ticket) => ticket.openChildren === 0 && hasWaited(ticket, now, waits)).sort((a, b) => a.closedAt - b.closedAt);
}

/**
 * Whether `ticket` closed long enough before `now` by `waits`: more than `waits.canceled` for a canceled one and `waits.done` for any other, or, while pressed, more than {@link PRESSED_UNRELATED_MS} when the tracker says no open
 * ticket is related to it. An open relation only delays: the board relates every filed finding to its finder's ticket. PURE.
 */
function hasWaited(ticket: ClosedTicket, now: number, waits: ArchiveWaits): boolean {
  const { closedAt, canceled, openRelated } = ticket;
  const unrelated = waits.pressed && openRelated === 0;
  const wait = canceled === true ? waits.canceled : waits.done;
  return closedAt < now - (unrelated ? PRESSED_UNRELATED_MS : wait);
}

/** Whether every After-merge check of `key` in `checks` is passed or superseded; a ticket with none has nothing to wait for. PURE. */
export function checksDone(checks: ChecksFile, key: string): boolean {
  return Object.values(checks.checks).filter((check) => check.key === key).every(({ state }) => CLOSED_CHECKS.has(state));
}
