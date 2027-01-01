import type { DiffRow } from "./find.types.ts";
import type * as movedModule from "./moved.test.support.ts";

/** One commit of the default branch that removed or renamed files: what the stand-in git answers of it. */
export type Commit = Readonly<{ commit: string; at: string; subject: string; rows: readonly DiffRow[] }>;

/** What the stand-in clone holds: the paths on its default branch, its head and the head it started at, the commits that removed from it (newest first), and whether it can be read. */
export type Branch = { head: string; start: string; present: Set<string>; commits: Commit[]; broken?: boolean; calls: string[][] };

/** The runs a test queue starts, and when. */
export type Started = Readonly<{ running: readonly string[]; at: number }>;

/** A pool over a stand-in clone, as `movedPool` makes it. */
export type Pool = ReturnType<typeof movedModule.movedPool>;
