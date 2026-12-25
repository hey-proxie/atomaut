import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** What a place's reason is worded from: the run, the member of its batch it stands by (itself when it has none), the clock, whether a pull request is stacked on it, and whether it is a finding the board queued. */
export type Placed = Readonly<{ entry: Entry; leader: Entry; now: number; isStackedOn: boolean; isLastFinding: boolean }>;
