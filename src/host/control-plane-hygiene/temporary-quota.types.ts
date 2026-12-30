/** One user's disk quota on a path: its hard and soft limits in KiB, and the bytes it uses. */
export type UserQuota = { hardKb: number, softKb: number, usedBytes: number };

/** What is read for one path's quota: its mount options, its quota and the df figure. */
export type QuotaReading = { mountOptions: string | null, quota: UserQuota | null, quotaError: string | null, dfFreeBytes: number | null };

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
