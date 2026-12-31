import type { DecisionSession } from "../decision-telling/tell-decision.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { DecisionDependencies } from "./decision-route.types.ts";

/** What the two routes that write a ticket's Decisions read of the board: its tracker, clock and queue, where it keeps its state, how it starts a run past its overlap, wakes its pool and words its queue for the page. */
export type DecisionBoard = Readonly<{
  source: DecisionDependencies["source"]; now: () => number; store: Readonly<{ get: () => Queue; set: (queue: Queue) => void }>;
  start: (key: string) => Promise<void>; wake: () => void; view: () => object; settings: Readonly<{ stateDir: string }>;
  tellDecision?: (key: string) => Promise<DecisionSession>;
}>;

/** A request to write a ticket's Decisions: the route's `verb`, the ticket's `key`, and the JSON `body`. */
export type WritingRequest = Readonly<{ verb: string; key: string; body: Readonly<Record<string, unknown>> }>;
