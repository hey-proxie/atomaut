/**
 * The types of `remote.ts`.
 */

/** Cuts a release of the throwaway remote: its version, and the summary its changelog line starts with (`Breaking: ` marks a breaking release). */
export type Release = (version: string, summary?: "Breaking: ") => void;

/** The inputs of one release cut: the remote's folder, its git, the version and the changelog summary. */
export type ReleaseCut = { remote: string; git: (arguments_: string[]) => string; version: string; summary: string };
