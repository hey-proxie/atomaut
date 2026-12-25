/**
 * Types of `host-check-history.ts` and its test: the findings a reading keeps, the entries of the history file, and the requests that record one.
 * @module
 */
import type { runProgram } from "../programs/plugin-install.ts";
import type { RunResult } from "../service.ts";

/** One finding `host:check` made, kept with its unit and problem only. */
export type HistoryFinding = Readonly<{ unit: string; problem: string }>;

/** What `host:check` said: either a list of findings, or that it could not be read, with why. */
export type Reading = Readonly<{ ok: true; findings: readonly HistoryFinding[] }> | Readonly<{ ok: false; why: string }>;

/** One update that moved `current`: when it was read, the release before (null when there was none), the release after, and what that release's `host:check` said. */
export type HistoryEntry = Readonly<{ at: number; from: string | null; to: string; reading: Reading }>;

/** What `current` was before an update and what it is after. */
export type Move = Readonly<{ from: string | null; to: string }>;

/** The seams of a recording: the program runner, the clock, the `node` binary and the environment, each this machine's unless given. */
export type Seams = Readonly<{ run?: typeof runProgram; now?: () => number; node?: string; env?: NodeJS.ProcessEnv }>;

/** What a recording is asked for: the tool whose new release is checked, the history file, and the move that was made. */
export type HostCheckRequest = Readonly<{ tool: string; path: string; move: Move }>;

/** What an entry is made from: the time it was read, the move, and the `host:check` process's result. */
export type EntryInput = Readonly<{ at: number; move: Move; result: RunResult }>;

/** A value read from a file that may or may not be a reading: each part is checked before it is used. */
export type ReadingCandidate = Readonly<{ ok?: unknown; why?: unknown; findings?: unknown }>;

/** A report `host:check --json` printed, before its parts are checked: whether it was asked, why not, and its findings. */
export type UnvalidatedReport = Readonly<{ asked?: unknown; why?: unknown; findings?: unknown }>;
