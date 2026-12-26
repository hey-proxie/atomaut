import type { AutoMergeRead } from "../plugins/contracts/code-host-rows-pullwork.types.ts";

/** What disarming a held pull request's auto-merge reports: whether it is disarmed, and why it is not. */
export type DisarmVerdict = { disarmed: boolean; reason: string; };

/** The read of a held pull request's auto-merge after a disarm: the read itself, or the failure that says why it could not be had. */
export type AutoMergeAfterDisarm = { read: AutoMergeRead } | { failure: string };
