/** The body `inDirectory` runs with a fresh scratch directory and the queue file inside it. */
export type InDirectoryBody<T> = (directory: string, queue: string) => T;

/** The stdout and stderr writers as they were before a test muted them. */
export type SavedWrites = { out: typeof process.stdout.write; err: typeof process.stderr.write };

/** A body `quietly` runs with the terminal muted. */
export type QuietBody<T> = () => T;

/** What `send` is given: the seat, its stance, the queue file, the herdr run and the seats the test declares. */
export type SendOptions = {
  label: string;
  stance: string;
  queue: string;
  run: (commandArguments: string[]) => string;
  labels?: string[];
};

/** A queued handoff as the tests write it to the queue file. */
export type Queued = { id: string; session: string; prompt: string; queuedAt: number; decision: boolean; fyi: boolean };

/** The options `entry` takes: whether the order declares a decision, and its text. */
export type EntryOptions = { decision: boolean; prompt?: string };

/** The options `tick` takes: the queued handoffs and the stdin the wake reads. */
export type TickOptions = { queued: Queued[]; stdin?: string };

/** The arguments `runTick` takes: the queued handoffs and the stdin the wake reads. */
export type TickRunInput = { queued: Queued[]; stdin: string };

/** A queue entry reduced to the identifier the tests compare. */
export type HandoffId = { id: string };
