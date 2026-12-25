import type { Git } from "./git-repair.types.ts";

/** What the stand-in git does beside reading: whether `fetch` and `fsck` succeed, and each call it was given, as one line. */
export type MemoryRepairGit = { git: Git; failing: Set<"fetch" | "fsck" | "checkout">; calls: string[] };

/** One checkout as the stand-in holds it: its folder, and the files its `HEAD` holds, by path to text. */
export type CheckoutHead = { cwd: string; head: Readonly<Record<string, string>> };

/** A file the stand-in restores by `checkout`: its path, and its committed text when it has one. */
export type RestoreRequest = { path: string; text: string | undefined };
