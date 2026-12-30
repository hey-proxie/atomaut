import type { RunEvent, RunEventKind } from "../queue/run-log.types.ts";

/** What a call asks for: one ticket's log, or one kind over every log, from `since` on. */
export type RunLogQuery = Readonly<{ key?: string; kind?: RunEventKind; since?: number; isJson: boolean }>;

/** One event, with the ticket whose log holds it. */
export type TicketEvent = Readonly<{ key: string; event: RunEvent }>;

/** The command's exit code and what it says; `refused` sends it to stderr. */
export type RunLogResult = Readonly<{ code: 0 | 1 | 2; out: string; refused?: true }>;

/** An event as a file holds it, its fields by name. */
export type WrittenEvent = Readonly<Record<string, unknown>> & Readonly<{ at: number; kind: string }>;

/** A board a test reads: its host file, and its state directory. */
export type FixtureBoard = Readonly<{ host: string; state: string }>;

/** What a test does while the process is in another time zone. */
export type ZonedWork = () => void;
