/**
 * Types of `release-world-real.ts`: the options a unit runs under when a test starts it as a real program.
 */

/** Where a script runs, and with what environment; this process's when a field is left out. */
export type NodeScriptOptions = Readonly<{ cwd?: string; env?: NodeJS.ProcessEnv }>;
