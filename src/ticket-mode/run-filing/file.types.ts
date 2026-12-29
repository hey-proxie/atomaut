import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { ResolvedRunTicket, RunFiling } from "../../plugins/contracts/tracker-records.types.ts";
import type { WrittenTicket } from "./tickets.types.ts";
/** What filing needs: the tracker, the run's folder, its tickets, the team its request set (or null), and whether the run was stopped. */
export type Filing = Readonly<{ source: TicketSource; dir: string; tickets: readonly WrittenTicket[]; team: string | null; stopped: () => boolean }>;

/** How filing ended: the keys it filed, in the order filed, and why it did not finish (null when it did). */
export type Filed = Readonly<{ keys: readonly string[]; problem: string | null }>;

export type IdsByRef = Readonly<Record<string, string>>;

export type FiledKeysByRef = Map<string, string>;

export type ReadyTicket = Readonly<{ ticket: WrittenTicket; resolved: ResolvedRunTicket }>;

export type FilingPlan = Readonly<{ tickets: readonly ReadyTicket[]; ids: IdsByRef; filer: RunFiling }>;

/** The owner of the tracker a test files into: the tracker's failing key, when one is set. */
export type TrackerOptions = Readonly<{ failAt?: string }>;

/** A ticket a test's tracker has filed: its key and its URL. */
export type FiledTicket = { key: string; url: string };

/** The options of a test's file run: the tickets to file, and whether the run was stopped (never, by default). */
export type FileRunOptions = { tickets: unknown[]; stopped?: () => boolean };

/** The ids of the tickets a run's relations are made from, and the blockers and related tickets of one. */
export type RelationsOf = Readonly<{ blockers: readonly string[]; related: readonly string[] }>;

/** A ticket's key and its title's name, as a copy of a folder is named. */
export type KeyAndName = Readonly<{ key: string; name: string }>;

/** Holds the ids a run's tickets were filed under, by reference. */
export type WithIds = Readonly<{ ids: IdsByRef }>;

/** The tracker a ticket is created through: its source, which names an archived ticket, and its filing. */
export type Creator = Readonly<{ source: TicketSource; filer: RunFiling }>;

/** One create: the ticket as the run wrote it, with its names found, and the ids to file it under. */
export type Creation = ReadyTicket & Readonly<{ at: Parameters<RunFiling["create"]>[1] }>;

/** A new ticket's key, with the keys it is blocked by and related to. */
export type KeyedRelations = RelationsOf & Readonly<{ key: string }>;
