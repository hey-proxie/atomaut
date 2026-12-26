import type { BenchGit } from "./plan-git.types.ts";

/** The spread of the selections: how many of the `suite`'s test files each of `changes` changes selects. */
export interface Spread {
  suite: number;
  changes: number;
  p25: number;
  median: number;
  p75: number;
  p90: number;
  floor: number;
  overFifth: number;
  overHalf: number;
}

/** What one branch's `check:changed` would select: the number, the suite it is out of, and the line that run prints. */
export interface RefSelection {
  ref: string;
  selected: number;
  suite: number;
  line: string;
  fellBack: boolean;
}

/** `--refs <file>`, `--merges <n>` and `--base <ref>`, as given. */
export interface BenchOptions {
  refs?: string;
  merges?: number;
  skip?: number;
  mustSelect?: string;
  base?: string;
}

/** The flags of the command line as the strings they were given. */
export type ParsedBenchValues = { refs?: string; merges?: string; skip?: string; "must-select"?: string; base?: string };

/** The branch the selections are measured against, when the caller names one, and what answers for git. */
export interface Against {
  base?: string;
  git?: BenchGit;
}

/** The checkout a bench reads, and what answers for git. */
export type RepositoryOf = { root: string; git: BenchGit };

/** The scratch clone of the checkout that a body of work is run in. */
export type CloneBody<T> = (clone: string) => T;

/** The scratch clone a selection is made in, and what answers for git. */
export type PlanAt = { clone: string; git: BenchGit };

/** The lines a must-select check prints, and how many of its tests were missed. */
export type MustSelectReport = { report: string[]; missed: number };

/** A checkout and the scratch clone of it that a missed test is looked for in, with the branch the sha went to. */
export type MissedAt = { root: string; clone: string; head: string; git: BenchGit };

/** What a merge measurement is made with: how many merges, how many to skip, the base and what answers for git. */
export type MergesOptions = { count: number; skip?: number; base?: string; git?: BenchGit };
