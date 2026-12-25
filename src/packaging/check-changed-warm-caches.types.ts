/** A clone of a fixture project, and a function that adds a linked worktree of it. */
export interface CloneProject { main: string; worktree: () => string }

/** The `scripts` entry of a package.json, by script name. */
export interface PackageManifestScripts { scripts: Record<string, string> }
