import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** The run a restart asks about: its queue entry, its place, and when the restart that owes it was read, when one does. */
export type BootedRun = Readonly<{ entry: Entry; place: RunPlace; owedAt: number | undefined }>;
