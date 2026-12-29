import type { SpawnSyncOptions } from "node:child_process";

/** What one run of the tree-wide guards says: whether they passed, the lines to show, how many ran, and whether the run timed out. */
export type GuardRun = { ok: boolean; lines: string[]; ran: number; timedOut: boolean; };

/** The result of a spawned guard runner: its status, its output, and the error it failed with. */
export type GuardSpawnResult = { status: number | null; stdout?: string; stderr?: string; error?: Error; };

/** Runs a guard command and answers its result. */
export type GuardSpawn = (command: string, arguments_: string[], options: SpawnSyncOptions) => GuardSpawnResult;

/** The environment a guard run is given: variable names to values, a value may be unset. */
export type EnvironmentRecord = Record<string, string | undefined>;

/** The seams of the tracked-test discovery: the git listing, and how a path's text is read. */
export type GuardListingSeams = { lsFiles?: () => string; readFile?: (path: string) => string; };

/** The seams of a guard run: the environment, the timeout, the runner and the existence check. */
export type GuardRunSeams = { env?: EnvironmentRecord; timeoutMs?: number; spawn?: GuardSpawn; exists?: (path: string) => boolean; };

/** The output of a guard run, with the files it was given: its text, its lines, and whether it settled with exit 0. */
export type GuardRunnerOutput = { text: string; all: string[]; settled: boolean; files: string[] };

/** A reading of the runner's output: whether the guards passed, how many tests ran, and the lines to show. */
export type GuardReading = Pick<GuardRun, "ok" | "ran" | "lines">;

/** The runner's result for the timed-out or failed run, with the files it was given. */
export type GuardRunOutcome = { result: GuardSpawnResult; timedOut: boolean; files: string[] };

/** How a guard run is asked for: under rstest, or not, and the files to run. */
export type GuardInvocationAsk = { rstest: boolean; files: string[] };

/** The command a guard run starts, with its arguments. */
export type GuardCommand = { command: string; args: string[] };

/** The result and whether it timed out, for the line that says why a run had nothing to read. */
export type GuardExitAsk = { result: GuardSpawnResult; timedOut: boolean };
