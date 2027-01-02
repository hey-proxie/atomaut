import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { OriginReader } from "../reviewer-port/reviewer-port.types.ts";

/** What the route acts on: the queue, the clones' paths, the host file that lists them now, a reader of their origins (warmed, as `warmOrigins` answers it), a function that wakes the pool, and the queue as the page reads it. */
export type RepositoryHoldRouteDependencies = Readonly<{
  store: { get: () => Queue; set: (next: Queue) => void };
  clones: Readonly<Record<string, string>>;
  hostFile: string;
  origins: () => Promise<OriginReader>;
  wake: () => void;
  view: () => unknown;
}>;
