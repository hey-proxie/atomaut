// @ts-check
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** What a test board changes of one queued ticket: its priority, its labels and its entry's fields. */
export type Changed = Readonly<{ priority?: number; labels?: readonly string[]; entry?: Partial<Entry> }>;

/** A test board's slots, and the free GB of its host when it has one. */
export type BoardRoom = Readonly<{ max?: number; free?: number }>;
