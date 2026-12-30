import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";

/** What is remembered of a working run's pane: its workspace, when it was last read (or first seen) and whether that read showed a prompt. */
export type ScreenPane = { workspace: string; readAt: number; shown: boolean };

/** The panes a pool remembers, by the run's herdr name. */
export type ScreenPanes = Map<string, ScreenPane>;

/** A running run herdr lists as working, by its herdr name. */
export type WorkingRun = { name: string; entry: Entry };

/** A working run with what is remembered of its pane. */
export type WorkingLook = WorkingRun & { pane: ScreenPane };

/** What one listing's screen reads work on. */
export type ScreenReads = { context: PoolContext; panes: ScreenPanes; status: Map<string, string> };

/** A screen read, as a test counts it: the pane and the time. */
export type CountedRead = { pane: string; at: number };
