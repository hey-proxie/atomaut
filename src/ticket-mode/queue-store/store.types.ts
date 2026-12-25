// @ts-check
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { QueueStore } from "../pool/pool-context.types.ts";

/** A function run with no arguments, such as a save that waits or a clock's call. */
export type Task = () => void;

/** The function that cancels a call that is still waiting to run. */
export type CallOff = Task;

/** A function that is given one line of text, such as a place a failure is said. */
export type LineSink = (line: string) => void;

/** A store that can be told to save what still waits. `flush` writes nothing when nothing waits, and throws when the save fails. */
export type SavingStore = QueueStore & Required<Pick<QueueStore, "retry">> & Readonly<{ flush: () => void }>;

export type QueueSaverDependencies = Readonly<{
  /** Saves the queue; throws when it cannot. */
  save: (queue: Queue) => void;
  /** Told each queue that differs from the one before it. */
  changed?: (queue: Queue) => void;
  /** Where a joined save that failed is said. */
  err: (line: string) => void;
  /** Runs `run` once after `ms`, and answers how to call it off: a timer that keeps no process alive, unless a test drives it. */
  later?: (run: () => void, ms: number) => () => void;
}>;

/**
 * Where the file stands against the queue in memory: as it was `loaded`, when there may be no file, or one that leaves out what the load filled in from the host's settings, so the first `set` is saved even when it changes nothing; `saved`, behind it by `readings` alone, or behind it by an `owed` change, one to be saved at once. It stays owed only when that save failed.
 */
export type Behind = "loaded" | "saved" | "readings" | "owed";
