// @ts-check

/** One command a host asks to pass before a run starts: the name the board shows, the shell command, and how long it may take. */
export type Preflight = Readonly<{ name: string; run: string; timeoutSeconds: number }>;

/** What a command did: its exit status (null when it was killed), whether it ran out of time, and what it printed. */
export type PreflightRun = Readonly<{ status: number | null; timedOut: boolean; output: string }>;

/** Run one shell command, with `timeoutMs` to answer. Injected, so a test runs no process. */
export type PreflightExec = (command: string, timeoutMs: number) => Promise<PreflightRun>;

/** Why runs are held: the command that failed, and the first line it printed or what became of it. */
export type Held = Readonly<{ name: string; reason: string; since: number }>;

/** What one pass over the commands came to: all passed, or the first that did not. */
export type PreflightResult = Readonly<{ ok: true }> | Readonly<{ ok: false; name: string; reason: string }>;

/** The failed pass over the commands: the command that failed, and why. */
export type PreflightFailure = Extract<PreflightResult, { ok: false }>;

/** The last pass or failure a gate has, and the time it was reached (the gate's clock). */
export type SettledPass = { at: number; result: PreflightResult };

/** What running one command came to: the run that did it, or the error that stopped it from starting. */
export type PreflightOutcome = { ran: PreflightRun } | { error: unknown };

/** The error a command's child process ends with, as Node reports it, with the fields the runs read. */
export type ChildFailure = NodeJS.ErrnoException & { killed?: boolean; code?: number | string; signal?: string | null };

/** One command's row in a test's table of exits: its status, whether it timed out, and what it printed. */
export type ExitRow = { status: number | null; output?: string; timedOut?: boolean };

/** A test's table of exits, by the command that is run. */
export type ExitTable = Record<string, ExitRow>;
