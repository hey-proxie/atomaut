/**
 * Types of `herdr-service.test.ts`: a herdr server as the process list reads it, and the options of the mover a test builds.
 * @module
 */

/** A process as the process list reads it: its pid and its argument vector. */
export type ServerProcess = { pid: number; argv: readonly string[] };

/** The options of the test's mover: how many runs are live (false when the queue cannot be read; the default is two). */
export type MoverOptions = { live?: number | false };
