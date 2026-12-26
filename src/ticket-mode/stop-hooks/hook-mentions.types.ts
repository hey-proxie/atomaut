// @ts-check
/** Wraps a command in one way of running it, as the forms the tests try. */
export type CallForm = (call: string) => string;

/** A run's state folder, its ticket folder, and the judge of a command the run's worktree runs. */
export type StateRun = { state: string; ticket: string; judge: (command: string, cwd?: string) => number };
