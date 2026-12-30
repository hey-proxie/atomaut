import type { PullHead } from "../view-types-and-filters.ts";

/** An open pull request the watch recorded as approved, green and not merging, with its head and the reason. */
export type NotMergingPull = Readonly<{ url: string; head: PullHead; why: string }>;
