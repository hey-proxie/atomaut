/** What `check:changed` last passed on: the git tree it checked, and when. */
export interface CheckStamp { tree: string; at: number }

/** The tree a run checked, null when there is none to vouch for, and the `base` its caller named, if any. */
export type CheckedRun = Readonly<{ tree: string | null; base?: string }>;
