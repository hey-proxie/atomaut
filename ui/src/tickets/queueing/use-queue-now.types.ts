import type { QueueView } from "../../api/types.ts";

/** The queue as the page knows it: what the poll last read, with the runs the server has just answered for until the poll has caught up. */
export type QueueNow = Readonly<{
  queue: QueueView | null;
  /** Takes in the queue a Queue or a Queue its children was answered with. */
  learn: (answered: QueueView) => void;
}>;
