import type { RunCommand } from "../org-health/index.types.ts";
import type { ConditionalReads } from "./reads/read-memo-and-exit/conditional-reads.types.ts";
import type { Scope } from "./vocabulary.ts";
import type { runBatch } from "./reads/read-memo-and-exit.ts";

/** A branch on `origin` with the row it carries and the head it is at. */
export type RowBranch = { branch: string; head: string; row: number; };

/** A branch on `origin` with the row it carries. */
export type BranchOfRow = { branch: string; row: number; };

/** A branch, by its name. */
export type BranchNamed = { branch: string; };

/** A pull request of one branch: its number and its state (`OPEN`, `CLOSED`, `MERGED`). */
export type BranchPullRequest = { branch: string; number: number; state: string; };

/** A branch whose every pull request is closed unmerged, so a replacement may be built from it: the pull requests closed on purpose. */
export type ReplaceableBranch = { branch: string; head: string; prs: number[]; };

/** The candidates split by whether their arming is still to be done (`unarmed`) or is in force (`armed`). */
export type ArmingAnswer = { unarmed: number[]; armed: number[]; };

/** The open and the merged pull requests of one scope; `null` for a refused read. */
export type LanePrs = { open: any[] | null; merged: any[] | null; };

/** A merged pull request as the merged list reads it. */
export type MergedPr = { number: number; headRefName: string; mergedAt: string; title: string; labels: { name: string; }[]; };

/** The arguments of the due index a read writes: its path, the repository it is for, and the open rows. */
export type DueIndexArguments = { path: string; repo: string; rows: any[]; };

/** The options of `readOpenRows`: how commands run, the conditional reader, whether it runs at home, whether webhooks are on, and where the due index is. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- null reads without the conditional cache (`conditionalOf`, scope-tick-readings.ts), and leaving it out lets `readOpenRows` choose its own.
export type ReadOpenRowsOptions = { run?: RunCommand; conditional?: ConditionalReads | null; home?: boolean; webhook?: boolean; dueIndexPath?: string; };

/** The options of `readElsewherePrs`: the repositories to read, how commands run, the reads already known, and the batch runner. */
export type ElsewherePrsOptions = {
  /** The repositories to read; the home project's own when omitted. */
  scopes?: readonly Scope[];
  /** How commands run for the scope. */
  run?: (commandArguments: string[], repository?: string) => string;
  /** The reads already made, by scope. */
  known?: readonly { scope: Scope; read: { prs: any[] | null; }; }[];
  /** The batch runner: `runBatch` for `gh` itself. */
  batch?: typeof runBatch | undefined;
};

/** Runs a program with its arguments and answers its output. */
export type RunProgram = (command: string, commandArguments: string[]) => string;

/** What the gate's process counts of its reads: the reads answered from memory, and the distinct answers held at the end. */
export type ReadMemoCounts = { hits: number; held: number; };
