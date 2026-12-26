/** The options of one installed project: whether it gets its own `typescript` before the tool is added. */
export type InstalledProjectOptions = { withTypescript: boolean };

/** The `overrides` a project's lockfile records, when it records any. */
export type LockfileOverrides = { overrides?: Record<string, string> };

/** The one empty repository this file copies for the others, once it is made. */
export type EmptyRepositoryCache = { path?: string };
