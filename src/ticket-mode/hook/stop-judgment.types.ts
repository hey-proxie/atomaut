import type { Wait } from "../wait-on/index.types.ts";
import type { OutcomeRead, StopIo, StopSubject } from "./stop-types.types.ts";
import type { HookResult } from "./refusal.types.ts";

/** What a `working` outcome is judged on: its subject, the time the outcome file was last written, the io, and the waits it declares. */
export type WorkingCall = Readonly<{ subject: StopSubject; mtime: number; io: StopIo; waits?: readonly Wait[] }>;

/** What a writer's mark file says: its mode, if it names one. */
export type ModeMark = { mode?: unknown };

/** The judgment of an allowed stop: the ticket folder, the count file, the outcome as it was found, the io, and the verdict the stop allows. */
export type AllowedStop = { ticketDir: string; counter: string; found: OutcomeRead | null; io: StopIo; verdict: HookResult };

/** The background work the session's transcript shows as live: its count, or why it could not be read. */
export type LiveWork = { live: number; unreadable?: string };

/** Reads the text of a file at a path. */
export type PathReader = (path: string) => string;

/** What a decision round's stop is judged on: its ticket folder, the outcome as it was read, the io, and what the run said as it ended its turn. */
export type RoundStopCall = Readonly<{ ticketDir: string; read: OutcomeRead; io: StopIo; said: string }>;
