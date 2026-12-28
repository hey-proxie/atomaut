// @ts-check

/** A time, as the verdict retry reads it. */
export type AtTime = { at: number };

/** Work whose log lines a test reads. */
export type LoggedWork = () => Promise<void>;
