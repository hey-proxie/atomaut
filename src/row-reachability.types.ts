/** Runs one git command with these arguments and returns its standard output; a test injects a fake. */
export type GitRunner = (arguments_: string[]) => string;

/** Reads the PR state of one remote ref, as `state` on the verdict's lines. */
export type RefStateReader = (ref: string) => string;

/** The git runner a caller may inject, so a test drives the checks without a real repository. */
export type GitDependencies = { run?: GitRunner; };

/** The readers `subjectAndRegionFacts` takes, each one replaceable by a test. */
export type SubjectReaders = {
  run?: GitRunner; refs?: () => string[]; state?: RefStateReader;
  regionFiles?: (body: string) => string[] | null;
};

/** The inputs of the body-side walk that `examinedOf` counts. */
export type ExaminedInput = {
  body: string; named: string[]; symbols: string[]; declared: string[] | null; refs: string[];
};

/** How much one check examined, as the verdict states it. */
export type ExaminedCounts = {
  paths: number; symbols: number; prose?: number; refs?: number;
  region?: number | null; declaredNoCommit?: boolean;
};

/** A symbol that is not on main, with the refs that carry it. */
export type SubjectMissing = { name: string; refs: string[]; };

/** A declared path that unmerged branches hold, with the PR state of each. */
export type HeldRegion = { path: string; refs: string[]; openPrs: string[]; };

/** A held region as the verdict receives it, where the open PRs may be left out. */
export type HeldRegionFact = { path: string; refs: string[]; openPrs?: string[]; };

/** A ref that holds a region, with its PR state. */
export type RefState = { ref: string; state: string; };

/** The PR state alone, for the branches a merge cost counts. */
export type StateOnly = { state: string; };

/** The inputs of the subject half: the symbols the row names and the refs that may carry them. */
export type SubjectsCheck = {
  symbols: string[]; refs: string[]; run: GitRunner; stateOf: RefStateReader;
};

/** The inputs of the contention half for every declared path that exists on main. */
export type HeldRegionsCheck = {
  present: string[]; refs: string[]; run: GitRunner; stateOf: RefStateReader;
};

/** The inputs of the contention half for one declared path. */
export type HeldRegionCheck = {
  path: string; refs: string[]; run: GitRunner; stateOf: RefStateReader;
};

/** A verdict: the exit code and the lines printed for it. */
export type Verdict = { code: number; lines: string[]; };

/** The shape a failed git call throws, whose exit status tells a no match from a real failure. */
export type ExecFailure = { status?: number; };

/** The facts `startability` reads: what the checks found about one row. */
export type StartabilityFacts = {
  row: number;
  subjectsMissing: SubjectMissing[] | null;
  heldRegions: HeldRegionFact[] | null;
  blockedLabel?: boolean;
  state?: string | null;
  closedAt?: string | null;
  examined: ExaminedCounts;
};
