import type { CloneAnswer } from "../../project/clone-of-key.types.ts";
import type { LabelEvent } from "../../claims/claim-provenance.types.ts";

/**
 * One process run, WITHOUT a throw: the status decides what an answer MEANS (`rev-parse --verify` exits 1 for "no such ref", which is an answer, and anything else is "could not ask", which is not one).
 */
export type GitRun = (directory: string, commandArguments: string[]) => { status: number | null, out: string };
/**
 * `cloneOf` (#3453) is the seam for WHERE A KEYED REPOSITORY'S CLONE LIVES; absent, it is `host.json`'s declaration ({@link cloneOfKey}).
 * `labelEvents` (#4789) is the row's `labeled`/`unlabeled` history, `null` for a read that could not be made; absent, the caller does not
 * date the session label and a merge counts from the claim record alone, as it did before.
 */
export type HostReads = { git: GitRun, exists: (path: string) => boolean, mtime: (path: string) => number | null, cloneOf?: (key: string) => CloneAnswer,
  labelEvents?: (row: number) => LabelEvent[] | null };
