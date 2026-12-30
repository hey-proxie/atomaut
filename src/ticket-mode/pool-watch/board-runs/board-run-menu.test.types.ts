import type { WriterRun } from "../../queue/queue-entries-and-outcomes.ts";

/** The kinds of run without a queue entry that live in a pane. */
export type Kind = WriterRun["mode"] | "publish";

/** The herdr verb a test has refused, or null for none. */
export type Refusing = { verb: string | null };

/** What a test does as the run's pane is read. */
export type OnRead = { act: () => void };

/** How a test's run starts: its kind, herdr's status for it, and since when it waits for its person, when it does. */
export type Started = Readonly<{ kind: Kind; status: string; waitingSince?: number; screen?: string }>;
