import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { Entry as DependencyEntry } from "../dependency-updates/filed.types.ts";
import type { ForeignReds } from "../pool-checks/pool-foreign-checks.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** One held pull request to read on the watch: the run that holds it, its address, and what is read of it. */
export type HoldOptions = Readonly<{ entry: Entry; url: string; read?: PullFeedback; reds?: ForeignReds }>;

/** The switches and starting records of the machine a test runs on. */
export type WorldOptions = { fixes?: boolean; records?: Record<string, DependencyEntry> };

/** The board's queue, held in a box so a test can replace it. */
export type QueueBox = { queue: Queue };
