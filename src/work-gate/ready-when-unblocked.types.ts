/** A row as a fresh read of GitHub gives it, for the promotion checks. */
export type LiveRow = { labels: string[], state: string, body: string, blockedBy: { nodes?: { number?: number, state?: string }[] } };
/** The reads and the promotion of one pass, against GitHub or a fake. */
export type ReadyIo = { read: (number: number) => LiveRow, mergedClosers: (number: number) => { number: number, mergedAt: string }[],
           promote: (number: number) => { ok: true } | { ok: false, refusal: string } };
/** What one pass did: the rows it promoted, the rows it kept with the reason, and the rows whose checks threw. */
export type ReadyResult = { promoted: number[], kept: { number: number, reason: string }[], errors: { number: number, message: string }[] };
/** A cleared row the tick found, with its row as the tick read it. */
export type ReadyClearing = { row: any };
/** The options of one pass: the cleared rows, the labels that mean a row is not startable, and the tick's time in milliseconds. */
export type ReadyPassOptions = { clearings: ReadyClearing[]; notStartable: readonly string[]; now: number };
/** The options of the step that checks and promotes one cleared row. */
export type ReadyStepOptions = { clearing: ReadyClearing; result: ReadyResult; io: ReadyIo; notStartable: readonly string[]; now: number };
/** The options of the step that records what happened to one cleared row. */
export type ReadyOutcomeOptions = { clearing: ReadyClearing; result: ReadyResult; why: string | null };
/** The options of the checks and the promotion of one row as the tick read it. */
export type ReadyPromoteOptions = { row: any; io: ReadyIo; notStartable: readonly string[]; now: number };
/** The options of the fresh-read check that says why a row is not promotable. */
export type ReadyNotPromotableOptions = { number: number; live: LiveRow; notStartable: readonly string[]; now: number };
/** A label as the row write takes it. */
export type ReadyLabel = { name: string };
/** A writer of one log line. */
export type ReadyLogLine = (line: string) => void;
/** The gate's own `gh` runner: an argument list in, its output out. */
export type ReadyGhRunner = (commandArguments: string[]) => string;

/** The fake GitHub's answer for a row's fresh read, by row number. */
export type ReadyLiveOverride = { labels?: string[]; body?: string; state?: string; blockedBy?: any };
/** The fake GitHub's merged pull request that names a row. */
export type ReadyMergedOverride = { number: number; mergedAt: string };
/** The setup of the fake GitHub in the test: the open rows and the answers by row number. */
export type ReadyWorldSetup = { rows: any[]; live?: Record<number, ReadyLiveOverride>; merged?: Record<number, ReadyMergedOverride>; refuse?: Record<number, string>; fail?: string[] };
/** One named check of a reopened edge, run against the result of a tick. */
export type ReopenedEdgeCheck<Run> = { name: string; check: (run: Run) => void };
