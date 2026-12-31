/** Lets a waiting promise go on. */
export type Release = () => void;

/** A step a test runs with the board's log captured. */
export type StderrAct = () => Promise<void>;

/** A rule a deny file lists: a pattern the path must not match. */
export type DenyRule = { pattern: string };

/** A clock: the time in milliseconds, read when it is asked. */
export type Clock = () => number;

/** What refuses a Dismiss besides the run's phase: `refuseOpenPull` refuses one whose ticket has an open pull request (HEY-627). */
export type DismissHow = Readonly<{ refuseOpenPull?: boolean }>;
