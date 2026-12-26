import type { MergedPr, OpenPr } from "../../claim-stall/stall-causes-and-claim-readings.ts";

/** A worktree of the clone, as `git worktree list` reports it, with what the fake host says of its status. */
export type Tree = { path: string; branch: string | null; dirty?: number; unpushed?: number };

/** The fake host's world: the clone's worktrees, the listing's failure status, and whether the clone is declared. */
export interface World {
  /** The clone's worktrees, as `git worktree list` reports them. */
  trees?: Tree[];
  /** `git worktree list` in the clone fails with this status. */
  listFails?: number;
  /** The clone's declaration: `false` is a key `host.json` does not declare. */
  declared?: boolean;
}

/** The inputs a reading takes beside the fake host: the open pull requests of each repository and the merged ones. */
export type ReadingInput = { open?: OpenPr[]; elsewhereOpen?: OpenPr[]; merged?: MergedPr[] };

/** The options of an exec: the directory the command runs in. */
export type ExecOptions = { cwd: string };

/** One exec the fake host records: its arguments and the directory it ran in. */
export type ExecCall = { arguments_: string[]; cwd: string };

/** What a decline is given: the trace it writes to, the execs it records, and the call it was made with. */
export type DeclineInput = { trace: string[]; execs: ExecCall[]; arguments_: string[]; cwd: string };

/** The options of a reading: the fake host's world beside the open and merged pull requests of the other repository. */
export type ReadingOptions = World & ReadingInput;
