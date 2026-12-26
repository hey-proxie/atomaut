/** One script, by file name beside this one, and its arguments. */
export type Check = { name: string; script: string; args: string[] };

/** What one check said: its name, its exit code (`null` when it did not exit) and the line that says how it ended. */
export type Outcome = { name: string; code: number | null; line: string };

/** `owed` is the commits asked and not answered (a could-not-ask, a timeout, or past the per-run cap), kept by name because the window moves on and would lose them. */
export type OutsideTrunkState = { at: number; checked: Record<string, true>; owed: string[] };

/** The commits marked answered in one run, by hash: `true` for each answered commit. */
export type CheckedCommits = Record<string, true>;

/** What a run did: nothing, for a stated reason, or the outcomes of its checks and how many commits it skipped. */
export type OutsideTrunkResult = { ran: false; why: "off" | "paced" | "commits-unreadable" } | { ran: true; outcomes: Outcome[]; skipped: number };

/** The dependencies of one run: the switches, the state, the commits, the checks and the clock. */
export type OutsideTrunkDependencies = {
  switches: Readonly<Record<string, boolean | undefined>>;
  now: number;
  /** Ignore the pacing: the scheduled workflow, and an operator's hand. */
  force?: boolean;
  readState: () => OutsideTrunkState | null;
  writeState: (state: OutsideTrunkState) => void;
  /** The first-parent commits of the project's trunk newer than `windowMinutes`, oldest first, or `null` when they could not be read. */
  commits: (windowMinutes: number) => string[] | null;
  run: (check: Check) => Outcome;
  say: (line: string) => void;
};

/** The values that replace the live reads of a run, for a test or an operator. */
export type LiveOverrides = Partial<Pick<OutsideTrunkDependencies, "switches" | "force" | "say">>;

/** The inputs of one sweep of the commits: the state read, the commits to ask, the window and the run's dependencies. */
export type CommitSweep = { state: OutsideTrunkState | null; commits: string[]; window: number; deps: OutsideTrunkDependencies };

/** The test rig's options: the exit code each check answers with (by name), the commits it reads (`{ list }`, with `list: null` for unreadable), and the dependencies that replace its defaults. */
export type RigOptions = Partial<Omit<OutsideTrunkDependencies, "commits">> & { answers?: Record<string, number | null>; commits?: { list: string[] | null }; };

/** The options of the gate's home-pass test: whether the listing was complete. */
export type ListingOptions = { listed: boolean };

/** Restores the console's log function that a test silenced. */
export type RestoreLog = () => void;

/** Restores the state path variable that a test pointed at its own file. */
export type RestoreEnvironment = () => void;

/** Reads the path of the state file, which is looked up when it is read or written. */
export type StatePathOf = () => string;

/** Writes one line of diagnostic output. */
export type SayLine = (line: string) => void;

/** Runs one check and returns its outcome. */
export type CheckRunner = (check: Check) => Outcome;

/** Reads the current time, in epoch ms. */
export type Clock = () => number;
