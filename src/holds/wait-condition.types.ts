import type { PrLabel } from "../pulls/pr-state/red-pr.types.ts";
import type { NpmWait, ReadableWait, TagWait, Wait } from "../wait-condition/waiting-for-parsing.types.ts";
/** A wait that stands although its condition is true. */
export type StaleWait = { item: WaitItem, wait: ReadableWait | NpmWait | TagWait, setter: string, remove: string[], resolvedAt: number | null };

/**
 * A pull request whose holds the gate may release: the sessions whose `hold:<session>` labels they are.
 */
export type HoldLift = { item: WaitItem, holders: string[], stale: StaleWait[] };

/**
 * An item carrying a wait that does not clear itself and no readable condition. `atOnce` is a `parked` row and nothing else holding it: a park with no reason is the defect itself, so it is named without waiting out `MANUAL_WAIT_HOURS` .
 */
export type BareWait = { item: WaitItem, fields: string[], quietSince: number | null, atOnce: boolean };

/** The state of one referenced pull request or row, as the gate reads it. */
export type RefFact = { state: "open" | "closed" | "merged", labels: string[], resolvedAt: number | null, changedAt: number | null };

/**
 * What the gate read about each referenced item. `releases` is what it read about each release fact: a package's dist-tags (`npm:<pkg>`) or whether a tag exists (`tag:<tag>`); a key ABSENT from it was not read, and that is an unknown, never "not published" and never "no tag". A reference ABSENT from `items` is one that could not be read, and that is an unknown, never "closed". `resolvedAt` is when the item closed or merged and `changedAt` its last update of any kind: a label condition is dated by the second, because the label changed no LATER than that and so the grace it earns is never too short. `null` when nothing dated it.
 */
export type WaitFacts = { items: Record<string, RefFact>, releases?: Record<string, Record<string, string> | boolean> };

/**
 * One open row or pull request as the wait readers see it. `blockers` are the numbers of the OPEN rows its native `blockedBy` edge names. `updatedAt` is epoch ms and the QUIET SINCE of the item, `null` when it was not read. `repoKey` and `repo` are set for an item of a repository other than the first (`owner/repo`, as the gate tagged it).
 */
export type WaitItem = { kind: "pr" | "row", number: number, repoKey?: string, repo?: string, labels: string[], body: string, comments: { body: string, createdAt: number }[], openBlockers: number, blockers?: number[], updatedAt: number | null };

/** An open row or pull request as `gh` prints it, as far as the wait readers look. `repoKey` and `repo` are stamped by the gate on an item of another repository. */
export type RawWaitRow = {
  number?: number | string; repoKey?: string; repo?: string; labels?: PrLabel[]; body?: string; comments?: RawComment[]; blockedBy?: RawBlockedBy; updatedAt?: string;
};

/** A comment as `gh` prints it. */
export type RawComment = { body?: string; createdAt?: string };

/** The rows a row is blocked by, as `gh` nests them. */
export type RawBlockedBy = { nodes?: RawBlocker[] };

/** One blocking row, open unless its state says otherwise. */
export type RawBlocker = { number?: number; state?: string };

/** A comment as the wait reads it: its body, and when it was made in milliseconds. */
export type CommentFact = { body: string; createdAt: number; };

/** What the stale waits are read from: the items, the facts about their references, and the clock. */
export type StaleWaitsInput = { items: WaitItem[]; facts: WaitFacts; now: number; };

/** One field a wait leaves on an item: its kind, and the label it is set by when it has one. */
export type WaitField = { kind: string; label: string | null; };

/** The waits an item declares, and when its wait marker was written (`null` when it was not). */
export type DeclaredWaits = { waits: Wait[]; markedAt: number | null; };

/** The holds that may lift now, and the stale waits that remain. */
export type LiftableHolds = { lifts: HoldLift[]; remaining: StaleWait[]; };

/** The clock and the sessions declared to hold a lift. */
export type LiftClock = { now: number; declared: ReadonlySet<string>; };

/** Some items, read at a clock. */
export type ItemsAtClock = { items: WaitItem[]; now: number; };

/** A reference to a pull request or a row that an item's waits name. */
export type ItemReference = { key: string; repo: string | null; number: number; };

/** A release fact an item's waits name: a package's dist-tag, or a tag of the remote. */
export type ReleaseReference = { key: string; kind: "npm"; pkg: string; } | { key: string; kind: "tag"; tag: string; };

/** The inputs of the umbrella edge: the holder's body, and the blocker with its number and body. */
export type UmbrellaInput = { holderBody: string; blocker: { number: number; body: string; }; };

/** An umbrella edge: the number of done-when clauses the blocker has. */
export type UmbrellaEdge = { doneWhens: number; };

/** A done-when clause a body names: the row and the clause number. */
export type NamedDoneWhen = { row: number; clause: number; };
