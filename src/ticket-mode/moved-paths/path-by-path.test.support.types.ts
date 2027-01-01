import type { Git } from "../worktree-ready/index.types.ts";
import type { DiffRow } from "./find.types.ts";

/** A clone as the read of one path after the other asks it: its git, folder and default branch ref, and the pull requests' file lists read so far, by commit. */
export type PathByPath = Readonly<{ git: Git; folder: string; ref: string; diffs: Map<string, readonly DiffRow[]> }>;
