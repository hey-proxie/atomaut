// @ts-check
import type { RunEvent } from "../../queue/run-log.ts";

/** A pull request of a ticket that merged: its address, when, and the commit that merged it when the run log holds it. */
export type Merge = Readonly<{ url: string; at: number; commit?: string }>;

/** What the reader knows: the tool folder this instance runs from (undefined when it has none), the clock, the merges of a ticket, which of their commits the running version holds, and whether a release holds a merge into another repository (absent, or undefined for a merge: the hour decides). */
export type InstalledReads = Readonly<{ toolRoot: string | undefined; now: () => number; merges: (key: string) => readonly Merge[]; held: ReadonlySet<string>; released?: (merge: Merge) => boolean | undefined }>;

/** The `package.json` fields that name the repository the tool was installed from: a string, or an object with its url. */
export type PackageManifestRepository = { repository?: string | { url?: unknown } };

/** A pull request of a ticket and when it merged, as the installed tests write it. */
export type MergeAt = { url: string; at: number };

/** The run-log event that says a pull request merged. */
export type MergedRunEvent = Extract<RunEvent, { kind: "merged" }>;
