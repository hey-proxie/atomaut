/** A run's pane: what the log calls the run, the unit its scope is named after, and the pane. */
export type RunPane = Readonly<{ label: string; unit: string; pane: string }>;

/** A sweep the server schedules: the work to run, and after how many milliseconds. */
export type ScheduledRun = { run: () => void; ms: number };

/** The work a logged run awaits. */
export type PendingWork = () => Promise<void>;

/** Puts a captured stream back as it was. */
export type RestoreStream = () => void;

/** The part of an error that herdr's failure carries its stderr in. */
export type StderrCarrier = { stderr?: unknown };
