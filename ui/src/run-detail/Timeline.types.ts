import type { TimelineRow } from "./run-timeline-model.types.ts";
/** The props of the Timeline: the rows of the run, newest first. */
export type TimelineProps = Readonly<{ rows: readonly TimelineRow[] }>;
