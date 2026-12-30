/**
 * The types of `inline-stage.ts`.
 */

/** A piece of work that answers a value, run in this process. */
export type Work<T> = () => T;

/** Puts back what the console printed to before it was sent to a file. */
export type RestoreConsole = () => void;
