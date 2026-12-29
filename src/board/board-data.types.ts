import type { collect } from "./board-data.ts";

/** A gh call: runs gh with its arguments and returns its stdout. */
export type GhRun = (arguments_: string[]) => string;

/** The options of a listing: the gh call it is read through, when one is handed in. */
export type ListingDependencies = { run?: GhRun; };

/** The options of the issues listing: the gh call it is read through, and the tracker asked. */
export type IssuesDependencies = { run?: GhRun; repo?: string; };

/** A merged pull request as the reconciliation reads it: its number, and its merge commit when GitHub reports one. */
export type MergedPull = { number: number; mergeCommit?: { oid?: string; }; };

/** A row as the label rules read it: its label names in one of the two shapes a listing gives. */
export type LabelledRow = { labelNames?: string[]; labels?: { name: string }[] };

/** A labelled row with the milestone it sits on, when it sits on one. */
export type MilestonedRow = LabelledRow & { milestone?: unknown };

/** The times of a pull request that its lifetime is measured between. */
export type DatedPull = Partial<{ createdAt: string | null; mergedAt: string | null }>;

/** A pull request with the files it changed. */
export type TouchingPull = { number: number; files?: { path: string }[] };

/** A pull request of a window read, as the conflict metrics read it. */
export type PullRow = MergedPull & DatedPull & TouchingPull & { updatedAt?: string } & Partial<{ closedAt: string | null }>;

/** A milestone as the code host states it. */
export type Milestone = { number?: number; title: string; open_issues?: number; closed_issues?: number } & Partial<{ description: string | null; due_on: string | null }>;

/** Everything the board document reads, as `collect` gathers it. */
export type BoardData = ReturnType<typeof collect>;
