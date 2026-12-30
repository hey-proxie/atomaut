import type { Entry, WorkingNote } from "../../queue/queue-entries-and-outcomes.ts";
import type { Wait, Woke } from "../../wait-on/index.types.ts";
import type { Judged } from "../../wait-on/wait-verdict.types.ts";

/** A run's working note before and after its stall watch, with the reads the changes need. */
export type StallNotes = { entry: Entry; before: WorkingNote | undefined; note: WorkingNote | undefined; judged: Judged | null };

/** The run, its status and its working note before the stall was judged. */
export type BackgroundInput = { entry: Entry; seen: string; before: WorkingNote | undefined };

/** A working note that a wake of the worker was sent for. */
export type WokenMark = { woke: Woke };

/** What the stall says of a run whose pane cannot be read. */
export type UnreadableSaid = Readonly<{ who: string; wait: Wait; why: string; until: number }>;

/** What is needed to judge a run's wait against the boxes others were given. */
export type JudgedForRun = Readonly<{ name: string; note: WorkingNote; members: readonly Entry[]; at: number }>;
