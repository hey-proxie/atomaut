import type { RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";

/** What a pool knows of the clones the host file still lists: the keys the last good read found gone, and what was said of a read that failed. */
export type LiveClones = { gone: ReadonlySet<string>; said?: string };

/** What is read of a host file here. */
export type HostClones = Readonly<{ clones?: unknown }>;

/** What one read of the host file changed: the clone keys that went since the read before it, and the repositories whose hold it released. */
export type ClonesRefresh = Readonly<{ newlyGone: readonly string[]; released: readonly string[] }>;

/** A test's case: one kind of hold, and what to call it. */
export type HeldCase = Readonly<{ name: string; hold: RepositoryHold }>;

/** One of a fake code host's questions about a repository, by its name. */
export type Question = (name: string, ...rest: readonly unknown[]) => Promise<unknown>;

/** A test's question whether what it waits for has happened. */
export type Happened = () => boolean;
