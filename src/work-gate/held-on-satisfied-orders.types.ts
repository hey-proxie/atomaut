import type { StaleWait, WaitItem } from "../holds/wait-condition.types.ts";

/** The registry and remote reads a tick's release facts are read with: `null` from either is a failed read, which is an unknown. */
export type ReleaseFactReaders = { distTags: (packageName: string) => Record<string, string> | null, tagExists: (tag: string) => boolean | null };

/** The seams of `remoteTagExists`: the tracker command runner and the repository the tag is looked for in. */
export type TagExistsSeams = { run: (commandArguments: string[]) => string; repo: () => string; };

/** What `readReleaseFacts` reads: the items whose waits name the facts, the readers, and the most distinct facts read. */
export type ReleaseFactsSeams = { items: WaitItem[]; readers: ReleaseFactReaders; limit?: number; };

/** The stale waits split by whether this module owns them: `held` are the rows held on a satisfied condition, `rest` keep `staleWaitOrders`'s text. */
export type HeldOnSatisfiedSplit = { held: StaleWait[]; rest: StaleWait[]; };

/** The most orders one tick emits. */
export type OrderCap = { limit: number; };

/** The open items an umbrella edge is read from. */
export type UmbrellaEdgeSource = { items: WaitItem[]; };

/**
 * A `ready` row held by a native edge onto an open row of `doneWhens` (more than one) done-whens, naming no condition.
 */
export type UmbrellaEdge = { item: WaitItem, blocker: number, doneWhens: number };
