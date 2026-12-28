import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** Where a board's log lines go: one line of a move, or of a file that was kept. */
export type QueueFilesLog = (line: string) => void;

/** How the files are opened: where `queue.json` is, the workers a queue that names none has, and where a move is said. */
export type QueueFilesOptions = Readonly<{ path: string; max: number; log: QueueFilesLog }>;

/** The queue as it was loaded, and how the next one is saved: `save` returns once it is committed, and THROWS when it could not be. `close` ends the database, and resolves once its checkpoint thread has exited; no save follows it. */
export type QueueFiles = Readonly<{ queue: Queue; save: (queue: Queue) => void; close: () => Promise<void> }>;

/** What this board last read or wrote in `queue.json`, and which file that was. */
export type OutsideQueueFile = Readonly<{ text: string; file: string | null }>;

/** A change made to a saved queue, for a test. */
export type QueueChange = (small: Queue) => Queue;

/** A case of a release that saved the queue in a way the test changes: what it is called, and the change. */
export type SavedByOlderCase = readonly [string, QueueChange];
