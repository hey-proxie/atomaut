// @ts-check
import { claimOf, overlapHits, pathsOverlap, repoPath as repositoryPath, sequenced, sharedPaths, type Claim } from "./overlap-hold.ts";
import { blockingHits } from "./overlap-stack.ts";
import type { ViewEntry } from "./view-types-and-filters.ts";

/**
 * The reservation that holds a queued run back (A11-556): the run that holds it (`key`), since when (`since`), and the files both claim, each the narrower path within its repository (`overlaps`), or the repository both name when one of the two
 * claims all of it (`repoWide`, with no `overlaps`).
 */
export type Reservation = Readonly<{ key: string; since: number; overlaps: readonly string[]; repoWide?: string }>;

/** A queued run that holds a reservation: it has `reservedSince`, which `recordReservations` (`queue/queue-reserve.ts`) sets once the run has waited on overlap for `tickets.overlapReserveMinutes`. */
type Reserving = ViewEntry & { reservedSince: number };

/**
 * The reservation that holds the queued run `entry`, or null when none does (A11-556). A run R holds one while it is queued with `reservedSince`, on the files it has waited on ({@link reservedClaim}, HEY-297). It holds `entry` back when all of these hold: R is another run, the two are not sequenced on
 * purpose (neither blocks the other), `entry`'s claim ({@link claimOf}, which leaves out scaffolding and declared generated files and gives none to a run started anyway) shares a file or a repository with what R reserves, and `entry` is the newer of the two. Reservations go
 * oldest first: of the runs that hold `entry` back, the one that has held a reservation longest is named. A run at work is never stopped by one, and a run that touches none of the reserved files is never held. `entries` is the whole queue. PURE.
 */
export function reservedBy(entry: ViewEntry, entries: readonly ViewEntry[]): Reservation | null {
  const oldest = oldestHolding(entry, entries);
  if (oldest === null) return null;
  const { key, since, shared, repoWide } = oldest;
  return repoWide === undefined ? { key, since, overlaps: [...new Set(shared.map(inRepositoryPath))] } : { key, since, overlaps: [], repoWide };
}

/** A file a queued run waits on, repository-prefixed, and the run that holds it or has it reserved. */
export type FileWait = Readonly<{ path: string; holder: string }>;

/** Each file the queued run `entry` waits on, through a run that blocks it or the reservation that holds it, with that run (HEY-297). A wait that names no file has none here. `entries` is the whole queue. PURE. */
export function fileWaits(entry: ViewEntry, entries: readonly ViewEntry[]): FileWait[] {
  return waitsOfFiles(entry, entries).flatMap(({ key, shared }) => shared.map((path) => ({ path, holder: key })));
}

/** Each wait of the queued run `entry` on files, with the run it is on: the runs that block it, then the reservation that holds it. `entries` is the whole queue. PURE. */
function waitsOfFiles(entry: ViewEntry, entries: readonly ViewEntry[]): readonly Readonly<{ key: string; shared: readonly string[] }>[] {
  const reservation = oldestHolding(entry, entries);
  const overlaps = blockingHits(entry, overlapHits(entry, entries)).map(({ holder, shared }) => ({ key: holder.ticket.key, shared }));
  return [...overlaps, ...(reservation === null ? [] : [reservation])];
}

/** What a queued run waits on by file: the repository-prefixed paths of its own claim, and whether one of its waits names no file. */
export type WaitedFiles = Readonly<{ files: readonly string[]; unnamed: boolean }>;

/**
 * What the queued run `entry` waits on by file (HEY-297): each path of its claim that it shares with a run that blocks it or with the reservation that holds it. It is the run's own path, not the narrower one: a run that claims a folder and waits
 * on one file in it waits on the folder, or newer runs could take its other files one after another and it would never start. A wait that names no file (a repository-wide claim, or a pull request whose files are not read)
 * is `unnamed`. `entries` is the whole queue. PURE.
 */
export function waitedFiles(entry: ViewEntry, entries: readonly ViewEntry[]): WaitedFiles {
  const waits = waitsOfFiles(entry, entries);
  const shared = waits.flatMap((wait) => wait.shared);
  return { files: claimOf(entry).paths.filter((own) => shared.some((path) => pathsOverlap(own, path))), unnamed: waits.some(({ shared }) => shared.length === 0) };
}

/** A reservation that holds a run back, with what the two share. */
type Holding = Readonly<{ key: string; since: number } & Shared>;

/** The oldest of the reservations of `entries` that hold the queued run `entry` back ({@link reservedBy}), or null. PURE. */
function oldestHolding(entry: ViewEntry, entries: readonly ViewEntry[]): Holding | null {
  if (entry.phase !== "queued") return null;
  const mine = claimOf(entry);
  const holding = entries.flatMap((other): Holding[] => {
    if (!isReserving(other) || !holdsBackNewer(other, entry, entries)) return [];
    const shared = sharedBetween(mine, reservedClaim(other));
    return shared === null ? [] : [{ key: other.ticket.key, since: other.reservedSince, ...shared }];
  });
  return holding.reduce<Holding | null>((oldest, each) => (oldest === null || each.since < oldest.since ? each : oldest), null);
}

/** Whether the reservation of `run`, whose claim is `claim`, covers all of it: it claims a repository, its wait names no file now, or none was recorded yet (a queue saved before HEY-297). PURE. */
const reservesWholeClaim = (run: ViewEntry, claim: Claim): boolean => claim.repoWide !== null || run.waitedUnnamed === true || run.waitedPaths === undefined;

/** Whether the claimed `path` is a file: a folder's ends in `/`. PURE. */
const isFile = (path: string): boolean => !path.endsWith("/");

/**
 * What the reservation of `run` covers (HEY-297): the whole repository where the run claims it; else the FILES of its claim it has waited on in this wait, so a plan the board rewrote drops from it what the plan dropped, or every file of its
 * claim ({@link reservesWholeClaim}). A folder claim is never reserved, since a queued run holds no other by one alone (HEY-319). The list only grows while the wait lasts, so a newer run takes each file of its claim from it at most once,
 * and the oldest run does not starve. PURE.
 */
function reservedClaim(run: ViewEntry): Claim {
  const claim = claimOf(run);
  if (claim.repoWide !== null) return claim;
  const paths = reservesWholeClaim(run, claim) ? claim.paths : sharedPaths(claim.paths, run.waitedPaths ?? []);
  return { paths: paths.filter(isFile), repoWide: null };
}

/** Whether `reserving` is a run other than `entry`, not sequenced with it on purpose, and older than it, so that its reservation may hold `entry` back. `entries` is the queue. PURE. */
const holdsBackNewer = (reserving: Reserving, entry: ViewEntry, entries: readonly ViewEntry[]): boolean =>
  reserving.ticket.key !== entry.ticket.key && !sequenced(entry, reserving) && isNewerThan(entry, reserving, entries);

/** Whether `run` is queued and holds a reservation. PURE. */
const isReserving = (run: ViewEntry): run is Reserving => run.phase === "queued" && run.reservedSince !== undefined;

/**
 * Whether `entry` is newer than `reserving`, which holds a reservation: `entry` has none and was queued later, or its own began later. Two reservations that began together, and two runs queued together, are told apart by their place in
 * `entries`, so no two runs hold each other. PURE.
 */
function isNewerThan(entry: ViewEntry, reserving: Reserving, entries: readonly ViewEntry[]): boolean {
  const isQueuedLater = queuedAfter(entry, reserving, entries);
  if (entry.reservedSince === undefined || entry.reservedSince === reserving.reservedSince) return isQueuedLater;
  return entry.reservedSince > reserving.reservedSince;
}

/** Whether `entry` was queued after `other`: later, or at the same moment (runs queued together share it) and later in `entries`. PURE. */
function queuedAfter(entry: ViewEntry, other: ViewEntry, entries: readonly ViewEntry[]): boolean {
  const queuedAt = (run: ViewEntry): number => run.queuedAt ?? 0;
  const place = (run: ViewEntry): number => entries.findIndex(({ ticket }) => ticket.key === run.ticket.key);
  return queuedAt(entry) === queuedAt(other) ? place(entry) > place(other) : queuedAt(entry) > queuedAt(other);
}

/** What two claims share: the repository-prefixed paths, or none and the repository when either claims all of it. */
type Shared = Readonly<{ shared: readonly string[]; repoWide?: string }>;

/**
 * What the claims `mine` and `theirs` share, or null when they share nothing: the paths both name ({@link sharedPaths}), or the repository when either claims all of it and the other names it. It is the overlap hold's rule (A11-374)
 * for two claims that are both of queued runs. PURE.
 */
function sharedBetween(mine: Claim, theirs: Claim): Shared | null {
  const repositoryWide = mine.repoWide ?? theirs.repoWide;
  if (repositoryWide !== null) return touches(mine, repositoryWide) && touches(theirs, repositoryWide) ? { shared: [], repoWide: repositoryWide } : null;
  const shared = sharedPaths(mine.paths, theirs.paths);
  return shared.length === 0 ? null : { shared };
}

/** Whether `claim` names a file in `repo`, or all of it. PURE. */
const touches = (claim: Claim, repository: string): boolean => claim.repoWide === repository || claim.paths.some((path) => repositoryPath(path)[0] === repository);

/** A repository-prefixed `path` within its repository. PURE. */
const inRepositoryPath = (path: string): string => repositoryPath(path)[1];

/**
 * What the card of a run held back by a reservation says: "Reserved by A11-523 since 23:36 UTC: both touch src/pool-cap.ts". It names at most five files, then how many more, and says the repository when no file is known. `reservation` is
 * what {@link reservedBy} found. PURE.
 */
export function reservationNote(reservation: Reservation): string {
  const lead = `Reserved by ${reservation.key} since ${utcClock(reservation.since)} UTC`;
  return reservation.repoWide === undefined ? `${lead}: both touch ${namedPaths(reservation.overlaps)}` : `${lead}: same repository, files not known`;
}

/** The repository-prefixed files the reservation of `run` covers, or null when `run` holds no reservation or one on a whole repository. PURE. */
export function narrowReservationOf(run: ViewEntry): readonly string[] | null {
  if (!isReserving(run)) return null;
  const { paths, repoWide } = reservedClaim(run);
  return repoWide === null ? paths : null;
}

/** What the card of the queued run `entry` says of the reservation it holds, naming the files it covers, or null when it holds none. PURE. */
export function holdsNote(entry: ViewEntry): string | null {
  if (!isReserving(entry)) return null;
  const lead = `Holds a reservation since ${utcClock(entry.reservedSince)} UTC`;
  const claim = claimOf(entry);
  const { paths, repoWide } = reservedClaim(entry);
  const files = [...new Set(paths.map(inRepositoryPath))];
  if (repoWide === null && files.length === 0) return null;
  const isCoversClaim = repoWide !== null || (reservesWholeClaim(entry, claim) && paths.length === claim.paths.length);
  if (isCoversClaim) return `${lead}: newer runs that touch its files wait for it`;
  return `${lead} on ${namedPaths(files)}: newer runs that touch ${files.length === 1 ? "it" : "them"} wait`;
}

/** `ms` as the time of day in UTC, `23:36`. PURE. */
const utcClock = (ms: number): string => new Date(ms).toISOString().slice(11, 16);

/** The most paths a note names. */
const MAX_PATHS_NAMED = 5;

/** The `paths` as a note lists them: the first {@link MAX_PATHS_NAMED}, then how many more there are. PURE. */
const namedPaths = (paths: readonly string[]): string =>
  (paths.length <= MAX_PATHS_NAMED ? paths : [...paths.slice(0, MAX_PATHS_NAMED), `and ${paths.length - MAX_PATHS_NAMED} more`]).join(", ");
