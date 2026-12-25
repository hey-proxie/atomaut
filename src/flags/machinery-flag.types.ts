import type { CanaryState, FlagRecord } from "../org-health/fleet-build-readings.ts";

/** The result of a switch: the new state and the line to print, or the refusal that leaves the file as it was. */
export type FlagOutcome = { ok: true; state: CanaryState; line: string } | { ok: false; refusal: string };

/** What a test or the command line replaces: the state directory, the moment, and where output and refusals go. */
export type MachineryFlagSeams = { dir?: string; now?: number; out?: TextWriter; err?: TextWriter; };

/** Writes a line of text somewhere, such as stdout or stderr. */
export type TextWriter = (text: string) => void;

/** The parsed command arguments a switch is made from, with the output and refusal writers. */
export type SwitchArguments = { verb: string | undefined; rest: readonly string[]; path: string; state: CanaryState; now: number; out: TextWriter; err: TextWriter };

/** A switch to make: which flag, turned on or off, the signals it watches, and who makes it at what moment. */
export type FlagSwitch = { on: boolean; name: string; signals?: readonly string[]; session: string; now: number; };

/** A flag's record as the file may hold it, with who set it and when, when it was set by a switch. */
export type AuditedFlagRecord = FlagRecord & { setBy?: string; setAt?: number };

/** A flag's record as a switch writes it: who set it and when. */
export type SwitchedFlagRecord = FlagRecord & { setBy: string; setAt: number };

/** A canary state read from the state file. */
export type CanaryStateRead = { state: CanaryState };

/** A refused read of the canary state file, with the reason. */
export type StateRefusal = { refusal: string };

/** The canary state read, or the refusal that leaves the file as it was. */
export type StateReading = CanaryStateRead | StateRefusal;
