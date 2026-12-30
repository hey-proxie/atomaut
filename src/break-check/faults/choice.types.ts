/** The shapes of the choice of faults a run tries. */
import type { Fault } from "../index.types.ts";

/** What a run says of a choice that left faults out. */
export type Choice = Readonly<{
  /** How many faults there were, and in how many files. */
  total: number;
  files: number;
  /** The files that got no fault, where there were more files than a run tries faults. */
  filesLeft: number;
  /** Whether the files' parts follow their changed lines, not their faults: a faults file has no changed lines. */
  isByLines: boolean;
  notChosen: readonly Fault[];
}>;

/** The faults a run tries, and the choice that was made of them: none where all are tried. */
export type Chosen = Readonly<{ faults: readonly Fault[]; choice?: Choice }>;

/** The most faults a run tries, and how many lines of each file changed: null where nothing says, so that each file counts by its faults. */
export type Limit = Readonly<{ most: number; changedLines: ReadonlyMap<string, number> | null }>;

/** The faults of one file, and what its part follows. */
export type FilePart = Readonly<{ file: string; faults: readonly Fault[]; weight: number }>;

/** A file that takes part in a sharing out: by `weight`, and never more than `room`. */
export type Claim = Readonly<{ file: string; weight: number; room: number }>;

/** What is read of the `package.json` at a checkout's root. */
export type Manifest = Readonly<{ atomaut?: Readonly<{ breakCheckFaults?: unknown }> }>;
