/** What watching a command needs besides the command: how long its last output is waited for, how everything it started is ended, and what is said of an exit of 0. */
export type Watch = Readonly<{ drainMs: number; endOthers: () => Promise<void>; cleanDetail: () => string }>;

/** Waits until a command's last output is read, or until the wait is given up. */
export type Drain = () => Promise<unknown>;

/** What is said of a command's exit, when it exited cleanly. */
export type CleanDetail = () => string;
