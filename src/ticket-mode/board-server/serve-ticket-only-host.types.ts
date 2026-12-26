/** Where a test's loaded-module recorder is written: the preload module, and the file its loads are appended to. */
export type LoadRecorder = { preload: string; loads: string };

/** What a `ticket:serve` child run ends with: its exit code, its output, and whether it started. */
export type ServeOutcome = { code: number | null; stdout: string; stderr: string; started: boolean };

/** The options of a `ticket:serve` child run: its home, a preload module, the stand-in gh, and what ends it. */
export type ServeRunOptions = { home?: string; preload?: string; gh?: string; stopWhen?: () => boolean };

/** A module run as a child process: its code, the folder it runs in, the host file it is given, and a preload module. */
export type ModuleRun = { code: string; root: string; host: string; preload?: string };

/** What a module run ends with: its exit code and its output. */
export type ModuleOutcome = { code: number | null; stdout: string; stderr: string };

/** A condition a test waits for. */
export type ReadyCheck = () => boolean;

/** A ticket, read by its key. */
export type TicketKey = { key: string };

/** What a child has said so far on its two streams. */
export type Heard = { stdout: string; stderr: string };
