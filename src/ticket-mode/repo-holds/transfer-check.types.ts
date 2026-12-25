import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** What the code host answered for a clone: the clone's key, the repository its origin names, and what the host calls it now (null when it could not say). */
export type Answer = Readonly<{ clone: string; configured: string; current: string | null }>;

/** A run whose store is read and set, as a test of the transfer check holds it. */
export type RunWithStore = Readonly<{ store: Readonly<{ get: () => Queue; set: (queue: Queue) => void }> }>;

/** A fake code host that says what a repository is now called. */
export type NamedHost = { currentRepositoryName: (name: string) => Promise<string | null> };
