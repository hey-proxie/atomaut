import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { RunWatch } from "./run-state.types.ts";
import type { RunDialogs } from "./run-stops/run-dialogs.types.ts";

/** This pass's reads of the running runs, the run labels it has watched, and whether it is a quick look (HEY-281). */
export type RunPass = { status: ReadonlyMap<string, string>; resumed: ReadonlySet<string>; watched: Set<string>; quick: boolean };

/** A running run's ending: the run, its status, what its dialogs read, and its allowance hold. */
export type RunFinish = { run: RunWatch; seen: string; dialogs: RunDialogs; outOfAllowance: boolean };

/** A running run's outcome settled: the run, its status, the run after its work was observed, and its allowance hold. */
export type RunSettle = { run: RunWatch; seen: string; current: Entry; outOfAllowance: boolean };

/** A run's pane status, and whether something already holds the run. */
export type LeftAloneRead = { seen: string; isHeld: boolean; isResumed?: boolean };

/** The run, its pane's status and what its dialogs read. */
export type ObserveWorkReads = { run: RunWatch; seen: string; dialogs: RunDialogs };
