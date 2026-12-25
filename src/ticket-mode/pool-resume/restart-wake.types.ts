import type { Entry, ResumeNote } from "../queue/queue-entries-and-outcomes.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { OwedRun } from "./owed-runs.types.ts";

/** The restart a resume note carries for a run it wakes. */
export type RestartEnd = NonNullable<ResumeNote["restart"]>;

/** A run of the queue, where it is kept, and the restart that owes it its resume. */
export type OwedRunPlace = Readonly<{ entry: Entry; place: RunPlace; owed: OwedRun }>;

/** The resume note of a run the board wakes, and the prompt it was sent as. */
export type WakeNote = Readonly<{ note: ResumeNote; prompt: string }>;
