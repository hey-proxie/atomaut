import type { ReleaseAnswer } from "./answers.types.ts";
import type { CannotAsk, LineLogger } from "./stall.types.ts";

/** A ledger line the releases source writes, so a release is not told twice. */
export type ReleaseNote = { reason: string; key: string };

/** The options of `observeReleases`: the repositories to read and what the ledger already holds. */
export type ReleasesOptions = { repos: readonly string[]; listReleases: (repository: string) => Promise<unknown> | unknown; seen: Set<string>; log?: LineLogger; };

/** What `observeReleases` reports: the events to send, the ledger lines to write, and the repositories that could not be read. */
export type ReleasesObservation = { events: Record<string, unknown>[]; notes: ReleaseNote[]; cannotAsk: CannotAsk[]; };

/** One repository's releases, with what the ledger already holds of them. */
export type RepositoryReadingQuery = { repo: string; releases: ReleaseAnswer[]; seen: Set<string>; };

/** What one repository's reading gives: its events and the ledger lines to write. */
export type ReleaseReading = { events: Record<string, unknown>[]; notes: ReleaseNote[]; };

/** Hands out 1, 2, 3 and so on, one per call. */
export type NextNumber = () => number;

/** A read that answers with a `T`. */
export type ReadOf<T> = () => T;
