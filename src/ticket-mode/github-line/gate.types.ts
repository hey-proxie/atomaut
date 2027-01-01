import type { Wait } from "../host-pressure/pool-fit.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { GithubLine, LineSettings, WaitWords } from "./line.types.ts";

/** What one pass judges by: the line, the settings, and the new work it has started so far. */
export type Judging = Readonly<{ context: PoolContext; line: GithubLine; settings: LineSettings; passed: Set<Entry> }>;

/** The GitHub gate of one pass: why a run waits, and what is told of each run the pass does start. */
export type GithubGate = Readonly<{ waitOf: (entry: Entry) => Wait | null; passes: (entry: Entry) => void }>;

/** Why one repository holds a run, or null. */
export type RepositoryWait = (repository: string) => WaitWords | null;
