import type { Drift, Facts, FileDrift } from "../events/event-drift.types.ts";

/**
 * What the event queue told this tick (agent-org#981). `changed` is the repositories the consumed events named; `healthy` is the caller's verdict that the receiver is alive (the
 * heartbeat is younger than its limit), so the probes may be skipped; `reconcileEverySeconds` replaces `MAX_UNCHANGED_SECONDS` while it is.
 */
export type TickEvents = { changed: ReadonlySet<string>, healthy: boolean, reconcileEverySeconds: number };

/**
 * what is kept per repository: the tag each probe path last returned, and when its generation last moved. `facts` is the content each tag was read with (agent-org#1207), by
 * probe path; a tag held without it (a file written before this check) is a baseline, not a drift. `factsReadAt` is when that content was read (agent-org#1431): the window
 * a drift is judged over starts there, because an event moves `bumpedAt` past it without re-reading anything.
 */
export type Held = { tags: Record<string, string>, bumpedAt: number, facts?: Record<string, Facts>, factsReadAt?: number };

/** One repository's probes as the pass ran them: the path, the tag held before it, the facts that tag was read with, and what the probe answered. */
export type RepositoryProbe = { path: string; held: string | undefined; heldFacts?: Facts; changed: boolean; etag: string | undefined; why: string; facts?: Facts; };

/** One repository as the pass's read leaves it: what it held and what it answered, the drift it inferred, and the pieces the write and the tick line read. */
export type RepositoryRead = { repo: string; held: Held; before: { counter: number; verified: number; } | null; due: boolean; probes: RepositoryProbe[]; drift: Drift | null; sameContent: number; changed: boolean; eventNamed: boolean; readAt: number; };

/** What a repository's read needs: the held tags, the cache root, the pass's time and reconcile window, whether events answer, and the event-named repositories. */
export type ReadContext = { tags: Record<string, Held>; root: string; nowS: number; reconcileSeconds: number; viaEvents: boolean; named: Set<string>; };

/** What the pass writes each repository against: the cache root, the home repository, the pass's time, whether events answer, and whether the drifts filed. */
export type WriteContext = { root: string; homeRepo: string; nowS: number; viaEvents: boolean; filed: boolean; };

/** An error that may carry the exit status a failed command gave. */
export type ExitStatusError = { status?: number | null };

/** What a tick's refresh of the repositories is made from: the repositories, the home repository, the config directory, the time, the events, and the drift filer. */
export type RefreshTickSnapshotOptions = { repos: string[]; homeRepo: string; configDir: string; nowMs?: number; events?: TickEvents; fileDrift?: FileDrift; };

/** The filer of a pass's drifts, the read cache directory the suppressions are counted in, and the time of the pass. */
export type DriftFilingContext = { file: FileDrift; root: string; nowMs: number };

/** What one repository's write gives back: the repository, the tags entry to hold for it, and the tick line said about it. */
export type RepositoryWriteResult = { repo: string; entry: Held; line: string; };

/** A repository's generation counter, and the time it was last verified. */
export type GenerationStamp = { counter: number; verified: number; };

/** One probe's path, and the tag held for it. */
export type ProbeRequest = { path: string; held: string | undefined; };

/** What one probe answered: whether it changed, the tag it returned, why, and the facts it read. */
export type ProbeAnswer = { changed: boolean; etag: string | undefined; why: string; facts?: Facts; };
