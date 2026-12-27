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
