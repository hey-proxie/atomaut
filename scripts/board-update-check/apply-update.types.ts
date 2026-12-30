/**
 * The types of `apply-update.ts`.
 */

/** A restart hook: it is told the name of the version it restarts on. */
export type RestartHook = (name: string) => void;
