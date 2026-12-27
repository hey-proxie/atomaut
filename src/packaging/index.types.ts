/** A value read loosely from fixtures and readers, where the test checks its shape itself. */
export type Any = any;

/** One row as `offeredByShare` returns it: only its number. */
export type OfferedRow = { number: number };

/** A body that runs once and gives back what it returns. */
export type RunBody<T> = () => T;

/** What a body gave back, with the text it wrote to standard error while it ran. */
export type QuietRun<T> = { value: T; err: string };

/** A capture of standard error: the text gathered so far, and the call that puts the stream back. */
export type StderrCapture = { text: () => string; restore: () => void };

/** A claim that was refused, with the reason it was refused. */
export type RefusedClaim = { reason: string };

/** An order a work-gate tick writes, as the packaging tests read it: the session it is for, its cause, subject, prompt and cause key. */
export type GateOrder = { session: string; cause: string; subject: string; prompt: string; causeKey: string };

/** One agent as herdr lists it: its label and its status. */
export type ListedSeat = { label: string; status: string };

/** A route or spawn that refused the order, with the reason it gave. */
export type RouteRefusal = { refusal: string };

/** A function that runs with one temporary folder, handed to it by a test helper. */
export type TemporaryDirectoryBody = (directory: string) => void;

/** The options a fake command runs with: the folder it runs in. */
export type CommandOptions = { cwd?: string };
