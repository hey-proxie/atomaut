import type { CannotAsk, LineLogger } from "./stall.types.ts";

/** One use of the emergency priority label, as the failure ledger records it. */
export type EmergencyUse = { repo: string; number: number; incident: string; at: number; };

/** The row a use names, by its repository and number. */
export type EmergencyRowQuery = { repo: string; number: number; };

/** Reads the failure ledger's text, or `null` when the file is absent. */
export type LedgerRead = () => string | null;

/** Reads a row as the tracker gives it. */
export type RowRead = (query: EmergencyRowQuery) => Promise<Record<string, any>> | Record<string, any>;

/** Reads the clock, in milliseconds. */
export type ClockRead = () => number;

/** The options of `observeEmergencyUses`: the readers, the clock and the log this reads through. */
export type EmergencyPriorityOptions = { readLedger: LedgerRead; readRow: RowRead; now: ClockRead; log?: LineLogger; };

/** What `observeEmergencyUses` reports: the events to send, and the uses that could not be read. */
export type EmergencyObservation = { events: Record<string, unknown>[]; cannotAsk: CannotAsk[]; };

/** The body of a test that runs in a fresh state directory. */
export type DirectoryBody = (directory: string) => Promise<void>;

/** A misuse the gate turned away: the row, who acted, and why. */
export type IgnoredUse = { number: number; actor: string | null; why: string; };

/** A use the gate honoured: the row and the incident it was used for. */
export type HonouredUse = { number: number; incident: string; };

/** The uses and misuses a test records in the gate's ledger. */
export type LedgerRecording = { honoured?: HonouredUse[]; ignored?: IgnoredUse[]; };

/** The GitHub reads a test's context offers. */
export type ApiRead = (path: string) => unknown;
