import type { writeFileSync } from "node:fs";
import type { CheckoutDependencies } from "../ticket-mode/reviewer-gate/review-checkout.types.ts";
import type { OrderClock } from "../ticket-mode/seat-prompt/order-clock.types.ts";
import type { dropHandoffs } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import type { CommandRunner, LiveAgent } from "./index.types.ts";

/** What the ended-session reader is given: the spare and reviewer cycle lines, the endings, and the registries of each start path. */
export type EndedSessionsInput = {
  cycles: { role: string; at: number }[]; endings: { session: string; at: string }[];
  registries: Record<string, { spawnedAt: number }>[];
};

/** A registry entry of a started instance: when it was spawned. */
export type StartedEntry = { spawnedAt: number };

/** A queued order, with its id, the session it is addressed to, its prompt, and when and how it was queued. */
export type QueuedOrder = { id: string; session: string; prompt: string; queuedAt?: number; decision?: boolean; fyi?: boolean };

/** A seat named only by its label. */
export type AgentLabel = { label: string };

/** What GitHub says of a row or pull request: whether it is open, and the live sessions that hold it. */
export type HolderFacts = { open: boolean; sessions: string[] };

/** Looks up a reference's holder facts, or `null` when GitHub would not say. */
export type HolderLookup = (ref: number) => HolderFacts | null;

/** The labels and open state of one issue, as the issue read gives them. */
export type IssueRead = { open: boolean; labels: string[] };

/** The live session that now holds what an order names, and the reference it holds. */
export type RoutedTo = { to: string; ref: number };

/** The only live holder of a reference is the order's own author, and the reference it holds. */
export type AuthorRef = { author: string; ref: number };

/** The references an order names, none of them open and held by a live session. */
export type UnnamedRefs = { none: true; looked: number[] };

/** The holder of an order's reference could not be read. */
export type UnknownHolder = { unknown: string };

/** Who now holds what an order is about, or why nobody does. */
export type OrderTarget = RoutedTo | AuthorRef | UnnamedRefs | UnknownHolder;

/** What settling an order says: whether it is done, and the line said for it. */
export type Settlement = { done: boolean; said: string };

/** What resolving the ended handoffs gives back: the ids no longer waiting, and the lines said about each order touched. */
export type ResolvedHandoffs = { settled: string[]; lines: string[] };

/** The inputs of recording one resolution: the order, its settlement, and the lists it is recorded in. */
export type RecordResolutionInput = { order: Pick<QueuedOrder, "id">; line: Settlement | null; settled: string[]; lines: string[] };

/** The facts the ended-session resolution reads: the seats, the ended labels, the holder lookup, the queue path, and the write seam and clock. */
export type EndedDependencies = {
  agents: readonly AgentLabel[]; ended: ReadonlyMap<string, number>; holder: HolderLookup; queuePath: string; write?: typeof writeFileSync; now?: number;
};

/** The inputs of finding the first live holder among an order's references. */
export type FirstLiveHolderInput = {
  order: Pick<QueuedOrder, "session">; author: string | null; agents: readonly AgentLabel[]; holder: HolderLookup; refs: number[];
};

/** The inputs of asking one reference for its live holder. */
export type HolderAtRefInput = {
  order: Pick<QueuedOrder, "session">; author: string | null; agents: readonly AgentLabel[]; holder: HolderLookup; ref: number; seen: AuthorRef[];
};

/** The inputs of carrying out one order's outcome: the order, what was found for its target, and the facts. */
export type OrderOutcomeInput<Outcome> = {
  order: QueuedOrder; outcome: Outcome; gone: string; dependencies: EndedDependencies; now: number;
};

/** The seats a delivery of queued orders may hand them to. */
export type DeliverySeats = { agents: LiveAgent[]; roster: string[] };

/** The facts and seams of delivering the queued handoffs, every one optional and passed through to `deliver`. */
export type DeliverDependencies = {
  run?: CommandRunner; queuePath?: string; drop?: typeof dropHandoffs;
  now?: number; budget?: number; unavailable?: (label: string) => string | null;
  sleep?: (ms: number) => void; contextRoot?: string; checkout?: CheckoutDependencies; clock?: OrderClock;
  goneSeats?: ReadonlyMap<string, string>; session?: string;
};

/** What delivering the queued handoffs gives back: what was sent, refused and settled, the gone seats, the ids carried, and the busy sessions. */
export type HandoffDelivery = {
  sent: string[]; refused: string[]; settled: string[]; goneSeats: Map<string, string>; ids: string[]; busied: Set<string>;
};
