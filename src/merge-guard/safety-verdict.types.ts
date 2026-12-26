import type { TestsFirstFacts } from "../ticket-port/tests-first-reads.ts";
import type { ApprovalFacts } from "./approval-head-rule.ts";
import type { GhRunner } from "./index.types.ts";

export type VerdictFacts = {
  pr: VerdictPr; branchTip: string | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the reads from GitHub give null when they failed (merge-guard.ts passes prLabels, approvals and testsFirst that way) and the callers that do not ask leave the key out (away-moves.ts, moved-signals.ts), which is a fact of its own
  prLabels?: string[] | null; approvals?: ApprovalFacts | null; testsFirst?: TestsFirstFacts | null;
};

/** The pull request the merge-safety verdict reads: its head OID, its number when the read named one, and its state. */
export type VerdictPr = { headRefOid: string; number?: number; state?: string; };

/** The pull request the tests-first lookup reads: its number, head, author and body. */
export type TestsFirstPull = { number: number; head: string; author: string | null; body: string | null; };

/** The options of the tests-first lookup: its runner, whether the flag is on, and the repository. */
export type TestsFirstOptions = { run?: GhRunner; enabled?: boolean; repo?: string; };

/** A row a pull request closes, with the repository it is in. */
export type ClosedRowRef = { number: number; repo: string; };

/** What a row's body says about `Tests-first:`: whether it is marked, and the test files it names. */
export type TestsFirstReading = { marked: boolean; paths: string[]; };

/** The part of a pull request's safety facts that the moved-on check reads: its approvals and tests-first facts. */
export type MovedOnFacts = Readonly<{ approvals?: ApprovalFacts; testsFirst?: TestsFirstFacts }>;
