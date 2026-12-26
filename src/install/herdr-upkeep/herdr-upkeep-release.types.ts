/**
 * Types of `herdr-upkeep-release.test.ts`: the ways a plugin's install action can stay broken.
 * @module
 */

/** How an install action stays broken: its command fails (`fail`), or its build leaves no release (`buildFails`). */
export type BrokenInstall = Readonly<{ fail?: string[]; buildFails?: boolean }>;
