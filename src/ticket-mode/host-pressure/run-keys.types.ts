import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** What the keys are read from: the queue, the repositories this machine has, whether it plans (a ticket with a plan to make is then on a planning run), and the keys of each reviewer started, by its unit. */
export type KeySource = Readonly<{ queue: Queue; clones: readonly string[]; plans: boolean; reviewers?: ReadonlyMap<string, readonly string[]> }>;

/** The entry fields a run's repository is read from. */
export type KeyedEntry = Pick<Entry, "ticket" | "plannedRepo" | "projectRepo" | "repos" | "paths" | "stepPaths">;
