/** The git answers a fixture tree gives, each one optional: its checked-out branch, its root folder, the changed paths, and the added ones. */
export type GitForOptions = { branch?: string; top?: string; files?: string[]; added?: string[] };
