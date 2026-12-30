import type { CheckRecord } from "../after-merge/checks.ts";
import type { LoopHourVerdict, LoopReadings } from "../after-merge/observe/loop-hour.types.ts";

/** A check as this command answers it: the record's standing, or, for an adopted id the board does not hold, no record of it; with the verdict of the last hour where the board has reached none and a run may need one. */
export type CheckStanding =
  | Readonly<{ id: string; state: CheckRecord["state"]; runner: CheckRecord["runner"]; result?: string; closedBy?: CheckRecord["closedBy"]; watching?: string; undecided?: string; handedOff?: string; verdict?: LoopHourVerdict }>
  | Readonly<{ id: string; state: "no-record"; verdict?: LoopHourVerdict }>;

/** The command's exit code, and what it prints: on stderr when it could not answer (`refused`), else on stdout. */
export type ChecksResult = Readonly<{ code: number; out: string; refused?: true }>;

/** Draws the standings of a ticket's checks as the command prints them: as text, or as JSON. */
export type ChecksPrinter = (key: string, checks: readonly CheckStanding[]) => string;

/** What was asked for: the ticket, and how to print its checks. */
export type ChecksRequest = Readonly<{ key: string; render: ChecksPrinter }>;

/** A check's standing on the board that holds no record of it: the verdict of the last hour, when there is one. */
export type UnheldStanding = Extract<CheckStanding, { state: "no-record" }>;

/** A check's standing on the board that holds a record of it. */
export type HeldStanding = Exclude<CheckStanding, { state: "no-record" }>;

/** The arguments of a test's instance: the check records its state folder holds, and its loop readings. */
export type ChecksFixtureOptions = Readonly<{ records?: readonly CheckRecord[]; readings?: LoopReadings }>;

/** The files of a test instance: its host file and its state folder. */
export type ChecksInstance = Readonly<{ host: string; state: string }>;
