import type { GithubCallCounts } from "../../../src/plugins/contracts/call-counts.types.ts";
import type { ExecOptions } from "../../../src/plugins/manifest.ts";

/**
 * The kinds a call is counted under. A `cli` call is any other `gh` command, which spends the same pools on its own.
 */
export type CallKind = "graphql" | "rest" | "cli";

/** The counter the `gh` calls are recorded in, and read back as counts. */
export type CallCounter = Readonly<{
  /**
   * Counts one call that is about to be made.
   * @param arguments_ the arguments the `gh` call is started with
   */
  record(arguments_: readonly string[]): void;
  /** Counts that a call just counted was a conditional read GitHub answered with 304, because that is the call whose cost is nil. */
  notModified(): void;
  /** The counts now. */
  read(): GithubCallCounts;
}>;

/** The clock and the log a call counter is built with. */
export type CallCounterDependencies = Readonly<{ now?: () => number; log?: (line: string) => void }>;

/** Writes one line of the counter's log. */
/** Starts a program with its arguments and options, and returns what it gave back. */
export type CommandRunner<Result> = (file: string, arguments_: readonly string[], options?: ExecOptions) => Result;

/** Writes one line of the counter's log. */
export type Log = (line: string) => void;
