/** A command that failed: the exit status it gave. */
export type CommandFailure = { status: number };

/** The options of the fake code host's tracker: the error its label creation refuses with, or empty for none. */
export type TrackerOptions = { labelFails?: string };
