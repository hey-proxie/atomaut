import type { PullHead } from "../view-types-and-filters.ts";

/** Why a pull request is out of the queue: auto-merge is on and GitHub reads it BLOCKED, or auto-merge is not on. */
export type OutOfQueueWhy = "armed-blocked" | "unarmed";

/** One pull request of a run stuck out of the merge queue: its address, its head as the watch recorded it, when the stamp began, and why. */
export type OutOfQueuePull = Readonly<{ url: string; head: PullHead; since: number; why: OutOfQueueWhy }>;

/** When a pull request out of the queue was first seen so (epoch milliseconds), and why. */
export type OutOfQueueStamp = Readonly<{ since: number; why: OutOfQueueWhy }>;
