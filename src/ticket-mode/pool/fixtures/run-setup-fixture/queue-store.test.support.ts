/** A queue held in memory, and what a test spends of it beforehand. */

import type { Queue } from "../../../queue/queue-entries-and-outcomes.ts";
import type { QueueStore } from "./queue-store.test.support.types.ts";

export function queueStoreOf(first: Queue) {
  let queue = first;
  return { get: () => queue, set: (next: Queue) => { queue = next; } };
}

/** Every run on the queue in `store` with its one fresh agent for stopping with no outcome already spent (A11-490), so the next such stop parks it as `no-outcome`, as every stop did before. */
export function spendNoOutcomeFallback(store: QueueStore): void {
  store.set({ ...store.get(), entries: store.get().entries.map((entry) => ({ ...entry, fallbacks: ["no-outcome" as const] })) });
}

/** Every run on the queue in `store` with its one fresh planner already spent (A11-492), so a plan that cannot be attached parks it as every such plan did before. */
export function spendFreshPlanner(store: QueueStore): void {
  store.set({ ...store.get(), entries: store.get().entries.map((entry) => ({ ...entry, fallbacks: ["fresh-planner" as const] })) });
}
