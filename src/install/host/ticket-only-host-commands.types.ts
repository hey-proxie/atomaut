/**
 * Types of `ticket-only-host-commands.test.ts`: the work a test runs with the environment set.
 * @module
 */

/** A piece of work run with some variables set in this process's environment. */
export type EnvironmentWork<T> = () => T;
