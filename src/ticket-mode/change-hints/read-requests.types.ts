import type { ChangeHint } from "./hint.types.ts";

/** A pull request the board holds open, with the head commits it has on record for it. */
export type HeldPull = Readonly<{ url: string; heads: readonly string[] }>;

/** What the board does for hints: what it holds open, the read of how one stands, and the read of some pull requests of one repository. */
export type HintedReads = Readonly<{
  openPulls(): readonly HeldPull[];
  recordStanding(url: string): Promise<void>;
  readPulls(urls: readonly string[]): Promise<void>;
}>;

export type ReadRequestDependencies = Readonly<{
  reads: HintedReads;
  log: (line: string) => void;
  /** Runs `run` once, `ms` from now. */
  later: (run: () => void, ms: number) => void;
}>;

/** The pull requests of each repository waiting for the end of its window (a repository with no entry has no window open), and the reads of how a pull request stands that are under way. */
export type Waiting = Readonly<{ windows: Map<string, Set<string>>; standing: Map<string, Promise<void>> }>;

/** What the reads of some hints are made with. */
export type Asking = Readonly<{ deps: ReadRequestDependencies; waiting: Waiting }>;

/** Takes the hints a source found, and asks the board for their reads. */
export type HintsReport = (hints: readonly ChangeHint[]) => void;

/** One hint taken, with the pull requests held open and the reads wanted so far. */
export type TakenHint = Readonly<{ hint: ChangeHint; open: readonly HeldPull[]; wanted: Map<string, string[]> }>;

/** The pull request a hint names, and whether it is one the board holds open. */
export type NamedBy = Readonly<{ url: string; isHeld: boolean }>;

/** A read that is said to have failed, when it rejects. */
export type FailureRead = () => Promise<void>;
