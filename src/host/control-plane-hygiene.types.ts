/** One workspace package: its folder, its name, and whether its root export points into `dist`. */
export type WorkspacePackage = { dir: string, name: string, rootExportsDist: boolean };

/** One user's disk quota on a path: its hard and soft limits in KiB, and the bytes it uses. */
export type UserQuota = { hardKb: number, softKb: number, usedBytes: number };

/** What is read for one path's quota: its mount options, its quota and the df figure. */
export type QuotaReading = { mountOptions: string | null, quota: UserQuota | null, quotaError: string | null, dfFreeBytes: number | null };

/** What the hygiene report measured, read once and rendered as rows. */
export type Measured = { trees: string[]; nmStates: string[]; venvStates: string[]; nmRealBytes: number; venvRealBytes: number; runsBytes: number; diskFreeKb: number; trap: DistributionTrap };

/** The report on per-worktree `dist` folders that another package imports by name. */
export type DistributionTrap = { checked: number; importedByOthers: number; exposed: WorkspacePackage[]; protectedByRoot: boolean; };

/** Reads one path's quota reading, by its path. */
export type ReadQuota = (path: string) => QuotaReading;

/** What a path's mount options were read as: the options, or the error they could not be read with. */
export type MountOptionsRead = { mountOptions: string | null; quotaError: string | null };

/** What a user's quota was read as: the quota, or the error it could not be read with. */
export type QuotaRead = { quota: UserQuota | null; quotaError: string | null };

/** The verdict on a path's quota: its state, and the detail that says why. */
export type QuotaVerdict = { state: "EXHAUSTED" | "CONSTRAINED" | "OK" | "NOT MEASURABLE"; detail: string; };

/** The verdict on a quota that is in use: its state, and the detail that says why. */
export type UsedVerdict = { state: "EXHAUSTED" | "CONSTRAINED" | "OK"; detail: string; };

/** The inputs of the packages named by an import: the repository root, the packages, and the files the grep matched. */
export type PackagesNamedIn = { repoRoot: string; packages: WorkspacePackage[]; rgOut: string[]; };
