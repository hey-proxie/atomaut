/** One synchronous child-process call the ledger times. */
export type SyncSpawn = "spawnSync" | "execFileSync" | "execSync";

/** One call site's account: the program it ran, how many calls, their total and the longest, in ms. */
export type BlockingSite = Readonly<{ site: string; program: string; count: number; totalMs: number; maxMs: number }>;

/** A function a spawn wrapper can take, whatever its arguments. */
export type AnyCall = (...arguments_: never[]) => unknown;

/** Puts the originals back on `node:child_process`. */
export type Restore = () => void;

/** Puts the wrappers in place, and answers how to put the originals back. */
export type Install = () => Restore;

/** One timed call: the program it ran, and the time it held the loop, in ms. */
export type TimedCall = Readonly<{ site: string; program: string; ms: number }>;

/** One spawn as it is counted: its kind, its first argument, and the time it held the loop, in ms. */
export type SpawnCount = Readonly<{ kind: SyncSpawn; first: unknown; ms: number }>;

/** One frame of a stack trace: its file and its line. */
export type StackFrame = Readonly<{ file: string; line: string }>;

/** The options that set a ledger's clock, output, name, stack reader and call listener. */
export type LedgerDependencies = Readonly<{
  /** The clock the calls are timed by, in ms. */
  now?: () => number;
  /** Where a slow call is said. */
  err?: (line: string) => void;
  /** The name the slow-call line starts with: the command, such as `ticket:serve`. */
  name?: string;
  /** The stack the call site is read from: this call's own unless a test gives one. */
  stack?: () => string;
  /** Told of every call as it is counted: the request thread counts the ones made after it listens (A11-282). */
  onCall?: (call: TimedCall) => void;
}>;

/** What a blocking ledger answers: the wrapped spawns, their install, and the worst call sites. */
export type BlockingLedger = Readonly<{
  /** `original`, timed into this ledger as `kind`. */
  wrap: <F extends AnyCall>(kind: SyncSpawn, original: F) => F;
  /** Puts the wrappers in place on `node:child_process`, once however often it is called, and answers how to put the originals back. */
  install: () => () => void;
  /** The `count` sites with the most time held in total, the worst first. */
  worst: (count: number) => readonly BlockingSite[];
}>;

/** The state one ledger keeps: its clock, its output, its call listener, and its accounts by call site. */
export type LedgerParts = Readonly<{
  now: () => number;
  err: (line: string) => void;
  name: string;
  stack: () => string;
  onCall: LedgerDependencies["onCall"];
  sites: Map<string, SiteAccount>;
}>;

/** One call site's running account, before it is rounded for the report. */
export type SiteAccount = { site: string; program: string; count: number; totalMs: number; maxMs: number };

/** What the probe script prints: what the spawn answered, and the ledger's worst sites. */
export type ProbeAnswer = { answered: string; health: { blocking: { site: string; program: string; count: number; maxMs: number }[] } };

/** A check of an installed ledger, given the function that puts the originals back. */
export type InstalledCheck = (uninstall: Restore) => void;
