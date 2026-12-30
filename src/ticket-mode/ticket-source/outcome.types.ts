import type { WrittenOutcome } from "../queue/queue-entries-and-outcomes.ts";

/** What a file may hold once it is read: an outcome the pool records, or the publish and new-ticket runs' kinds, which their own readers use. */
export type CheckedOutcome = WrittenOutcome | Readonly<{ kind: "published" }> | Readonly<{ kind: "drafted" }>;

/**
 * The result of checking a file. `ok` and `exact` is what the contract asks. `ok` without `exact` is the near miss, which the pool accepts and the
 * Stop hook refuses: it carries the `problem` the hook names. `!ok` carries the problem the same way. PURE.
 */
export type Checked =
  | Readonly<{ ok: true; exact: true; outcome: CheckedOutcome }>
  | Readonly<{ ok: true; exact: false; outcome: CheckedOutcome; problem: string }>
  | Readonly<{ ok: false; problem: string }>;

/** A pull request of a run that merged, as the board records it in the run's outcome file: where, the full SHA of the commit that merged it, and when (ISO), each null when the code host did not say. */
export type MergedPull = Readonly<{ url: string; commit: string | null; at: string | null }>;

/** A pull request of a run that closed unmerged, as the board records it in the run's outcome file: where, and when (ISO) when the code host said. */
export type ClosedPull = Readonly<{ url: string; at: string | null }>;

/** A file's parsed JSON value, or the refusal of a text that is not JSON. */
export type ParsedFile = { value: unknown } | { refusal: Checked };
