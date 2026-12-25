import type { Phase, WriterPhase } from "./queue-entries-and-outcomes.ts";

/** A live run, named for a person: a ticket's key (a batch by its tickets' keys), the publish run, or a writer run by its id, with its phase. */
export type LiveRun = Readonly<{ run: string; phase: Phase | WriterPhase }>;
