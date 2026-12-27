import type { PrEntry } from "../../pulls/pr-list-memory.ts";
import type { GhRun } from "../../gh/gh-conditional.types.ts";

/** What a recorder answers: the open pull request list, and the view of each pull request by number. */
export type RecorderAnswers = { list: PrEntry[]; views: Record<number, unknown>; };

/** A read run while the stderr of the program is caught. */
export type StderrCaughtRead = () => unknown;

/** A read run while the tick's scopes variable is set in the environment. */
export type EnvironmentRead = () => void;

/** The run a test hands the gate's reads: one `gh` call, aimed at a repository when it names one. */
export type ReadRun = GhRun;
