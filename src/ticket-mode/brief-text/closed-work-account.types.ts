import type { ClosedWorkRecord } from "./closed-work.types.ts";

/** A record of a closed pull request that held unique work, and the `.md` list the board kept beside it. */
export type KeptClosedWork = Readonly<{ file: string; record: Extract<ClosedWorkRecord, { kind: "unique" }> }>;

/** Which audience a brief section is for: the planner, who writes the plan's account, or the worker, whose pull request body carries it. */
export type Audience = "plan" | "pull request";

/** What a plan or pull request must account for: a commit by its SHA, a file by its path. */
export type Item = Readonly<{ kind: "commit" | "file"; name: string; pull: number }>;

/** A bullet of the section split at its verdict: what it names, and what it says after `carried over` or `dropped`. */
export type Bullet = Readonly<{ subject: string; detail: string }>;

/** The kind of a closed pull request whose work is unique to it. */
export type UniqueKind = { kind: "unique" };

/** A commit a closed pull request has, by its short sha and its subject. */
export type CommitSummary = { sha: string; subject: string };
