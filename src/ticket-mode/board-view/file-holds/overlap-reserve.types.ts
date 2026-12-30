import type { ViewEntry } from "../view-types-and-filters.ts";

/**
 * The reservation that holds a queued run back (A11-556): the run that holds it (`key`), since when (`since`), and the files both claim, each the narrower path within its repository (`overlaps`), or the repository both name when one of the two
 * claims all of it (`repoWide`, with no `overlaps`).
 */
export type Reservation = Readonly<{ key: string; since: number; overlaps: readonly string[]; repoWide?: string }>;

/** A queued run that holds a reservation: it has `reservedSince`, which `recordReservations` (`queue/queue-reserve.ts`) sets once the run has waited on overlap for `tickets.overlapReserveMinutes`. */
export type Reserving = ViewEntry & { reservedSince: number };

/** A file a queued run waits on, repository-prefixed, and the run that holds it or has it reserved. */
export type FileWait = Readonly<{ path: string; holder: string }>;

/** What a queued run waits on by file: the repository-prefixed paths of its own claim, and whether one of its waits names no file. */
export type WaitedFiles = Readonly<{ files: readonly string[]; unnamed: boolean }>;

/** A reservation that holds a run back, with what the two share. */
export type Holding = Readonly<{ key: string; since: number } & Shared>;

/** What two claims share: the repository-prefixed paths, or none and the repository when either claims all of it. */
export type Shared = Readonly<{ shared: readonly string[]; repoWide?: string }>;

/** A run that waits on the files of the queued run, with the key of that run and the files the two share. */
export type SharedFileWait = Readonly<{ key: string; shared: readonly string[] }>;
