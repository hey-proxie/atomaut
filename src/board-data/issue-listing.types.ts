import type { GhRun } from "../board/board-data.types.ts";

/** One step of the issue walk: the cursor of the next page, the tracker's own total, and whether the walk is done. */
export type IssueWalk = { after: string | null; totalCount: number; done: boolean; };

/** What the issue walk reads from: the GitHub CLI runner, the tracker as owner/name, and the rows read so far. */
export type IssueWalkSource = { run: GhRun; repo: string; nodes: any[]; };
