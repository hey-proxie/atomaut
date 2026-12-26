import type { FakePull } from "../../plugins/fakes/code-host.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** A run the fixture awaits, with nothing given back. */
export type AsyncRun = () => Promise<void>;

/** Puts back what the fixture replaced. */
export type Restore = () => void;

/** The condition a wait is for, read again on each turn. */
export type IsDone = () => boolean;

/** The queue a world starts with: a queue as it is, or one made from the head and base of the branch. */
export type QueueSource = Queue | ((head: string, base: string) => Queue);

/** The options a world is made with: its queue, its pull request's feedback, whether its clone can be listed, the git the pool runs and how long a listing takes. */
export type WorldOptions = {
  queue?: QueueSource;
  pull?: FakePull["feedback"];
  listable?: boolean;
  git?: Git;
  listingMs?: number;
};
