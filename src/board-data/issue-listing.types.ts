import type { GhRun } from "./checkout-commands.types.ts";

/** One step of the issue walk: the cursor of the next page, the tracker's own total, and whether the walk is done. */
export type IssueWalk = { after: string | null; totalCount: number; done: boolean; };

/** What the issue walk reads from: the GitHub CLI runner, the tracker as owner/name, and the rows read so far. */
export type IssueWalkSource = { run: GhRun; repo: string; nodes: IssueNode[]; };

/** One issue as the page query of the listing returns it. */
export type IssueNode = {
  number: number;
  title: string;
  state: string;
  createdAt: string;
  closedAt: string | null;
  url: string;
  labels: { totalCount: number; nodes: { name: string }[] };
  milestone: { number?: number; title: string } | null;
};

/** One issue in the shape every consumer of the listing reads: its labels as a list, and their names. */
export type IssueRow = Omit<IssueNode, "labels"> & { labels: { name: string }[]; labelNames: string[] };

/** The options of the issues listing: the gh call it is read through, and the tracker asked. */
export type IssuesDependencies = { run?: GhRun; repo?: string; };
