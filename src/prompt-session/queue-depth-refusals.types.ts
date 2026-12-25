/** What is already waiting for one target: how many orders, the age of the oldest, and how many are stale. */
export type QueueWaiting = { session: string; waiting: number; oldestMs: number; stale: number; };

/** The part of a waiting queue a refusal prints: how many orders wait, and how long the oldest has waited. */
export type WaitingDepth = { waiting: number; oldestMs: number; };

/** The depth of a seat's queue, as {@link queueDepth} reads it: what waits for the seat, or why it could not be read. */
export type QueueDepth = {
  mine?: {
    session: string; waiting: number; oldestMs: number; stale: number;
    decisions: number;
  };
  unreadable?: string;
};

/** One order judged against a deep queue, as {@link deepQueueRefusal} takes it. */
export type DeepQueueOrder = { label: string; text: string; decision: boolean; };

/** The refusal's body: the seat, the order's text, and what already waits there. */
export type DeepQueueMessage = { label: string; text: string; mine: WaitingDepth; };

/** The first lines of a refusal: the seat and what already waits there. */
export type DeepQueueHead = { label: string; mine: WaitingDepth; };
