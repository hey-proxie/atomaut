import type { SizeSample } from "./figures.ts";
import type { Pass } from "./pass.types.ts";
import type { Fate } from "./tally.types.ts";

/** A version folder being counted or taken whole, in one pass */
export type Whole = {
  pass: Pass;
  /** Where the folder is while it is read. */
  path: string;
  /** What the run's line says of it: a folder that already had its doomed name may have been set aside while in use, so it is not called unused. */
  label: "unused" | "being emptied";
  /** Whether it was made before the first run, so it waits for the permission. A creation time of 0 is unknown and counts as before. */
  isPiled: boolean;
  /** Whether this run removes it: decided once, so a permission given while it is counted waits for the next run, which renames it first. */
  taken: boolean;
  sample: SizeSample;
  fates: Map<Fate, number>;
};

/** Walks a folder to its end; false when its turn ended early */
export type Walk = () => boolean;

/** A folder renamed to its doomed name, where it now is */
export type RenamedTo = Readonly<{ target: string }>;

/** A folder that could not be renamed, and why */
export type RenameFailed = Readonly<{ failure: string }>;

/** Where a folder ended up after its rename: its doomed name, or why it is still where it was */
export type RenameOutcome = RenamedTo | RenameFailed;
