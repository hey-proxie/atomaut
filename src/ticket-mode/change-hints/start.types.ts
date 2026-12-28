import type { Fetch } from "../../event-tunnel.types.ts";
import type { PoolReads } from "./pool-reads.types.ts";
import type { SourceBook } from "./source-book.types.ts";

export type SourceDependencies = Readonly<{
  env: Readonly<Record<string, string | undefined>>;
  /** The board's state directory, where the cursor is kept. */
  stateDir: string;
  log: (line: string) => void;
  home?: string;
  now?: () => number;
  /** Where each repository's source is kept, for the board to show. */
  book?: SourceBook;
  /** How a look is repeated, {@link Schedule} by the host's own timer when it is left out. */
  schedule?: Schedule;
  /** What asks GitHub for a failed delivery again, for a test. */
  fetch?: Fetch;
}>;

/** The dependencies of a start, with the reads the pool offers. */
export type WithReads = Readonly<{ reads: PoolReads }>;

/** Stops what was started. */
export type Stop = () => void;

/** Runs `run` every `ms`, and returns what stops it. */
export type Schedule = (run: () => void, ms: number) => Stop;

/** The host file as far as change hints read it: its events setting and its state folder. */
export type HostFile = { events?: { source?: unknown }; stateDir?: unknown };
