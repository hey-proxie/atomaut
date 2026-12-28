import type * as promptSessionProgramModule from "../../sessions/prompt-session-program.ts";
import type { clearThenPrompt as settlingClearThenPrompt } from "../../sessions/prompt-session-program.ts";

/** The parts of one clear-then-prompt call in these tests: the herdr runner, the session, the order's text, and its settings. */
export type ClearThenPromptCall = { run: (commandArguments: string[]) => string; label: string; text: string; options?: Parameters<typeof settlingClearThenPrompt>[2] };

/** The stderr stream a test puts in place of the real one, with the writer that takes its text. */
export type StderrStream = { write: (chunk: string) => boolean };

/** The body of a test that runs inside a fresh directory, given its path. */
export type TemporaryDirectoryBody = (directory: string) => void;

/** A queue file to write: its path, how many orders it holds, and the age of the oldest in hours. */
export type AgedOrderQueue = { path: string; count: number; oldestHours: number };
/** What a test of a refused order changes about it. */
export type RefusedOrder = Partial<Parameters<typeof promptSessionProgramModule.queueOrLose>[0]>;
