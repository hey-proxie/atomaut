/** Where a line of the seeding goes: the console in a run, a test's own list in a test. */
export type Say = (line: string) => void;

/** What a run proved, which decides what it may publish. */
export interface Passed {
  typecheck: boolean;
  wholeTreeLint: boolean;
}

/** The git directory a checkout's root answers for, or null when git cannot name it. */
export type CommonDirectoryOf = (root: string) => string | null;

/** A cache's action that may fail: it is run for one cache and its failure is one line. */
export type CacheAct = () => void;

/** The answers the warm-cache module asks for, which a test may swap for stand-ins. */
export type WarmCacheSeams = { commonDirectoryOf: CommonDirectoryOf };
