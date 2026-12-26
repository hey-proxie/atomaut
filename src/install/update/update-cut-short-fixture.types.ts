/**
 * Types of `update-cut-short-fixture.ts`: the run an update migration ends with, the units a host has on disk, and the writer of a host's files.
 */

/** How a run of the migration ended. */
export type Ran = Readonly<{ code: number | null; signal: string | null; stdout: string; stderr: string }>;
/** The unit files a host has on disk: those that run, and those that do not. */
export type Units = Readonly<{ active: readonly string[]; stopped: readonly string[] }>;
/** Writes `text` to `path`, relative to the home, making its folder. */
export type Put = (path: string, text: string, mode?: number) => void;
