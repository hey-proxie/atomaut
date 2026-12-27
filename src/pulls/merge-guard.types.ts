import type { ApprovalFacts } from "../merge-guard/approval-head-rule.ts";
import type { TestsFirstFacts } from "../ticket-port/tests-first-reads.ts";
import type { Unreadable } from "../lib/unreadable.types.ts";

/** The facts one merge decision is made from: the pull request, its required checks and runs, the main tip, and what the rows and reviews say. */
export type MergeFacts = {
  pr: { number: number; state: string; baseRefName: string; headRefOid: string; };
  required: string[] | null;
  runs: { name: string; status: string; conclusion: string | null; completedAt: string | null; }[] | null;
  mainTipIso: string | null;
  behindBy: number | null;
  branchTip: string | null;
  closes: { number: number; title?: string; labels: string[]; }[] | null;
  prLabels: string[] | null;
  session: string | null;
  approvals?: ApprovalFacts | Unreadable;
  testsFirst?: TestsFirstFacts | Unreadable;
};

/** The facts a readiness decision is made from, once every lookup has answered. */
export type ReadinessFacts = {
  pr: MergeFacts["pr"];
  session: string | null;
  behindBy: number | null;
  approvals?: ApprovalFacts;
  testsFirst?: TestsFirstFacts;
  knownRequired: string[];
  knownRuns: NonNullable<MergeFacts["runs"]>;
  knownMainTipIso: string;
  knownBranchTip: string;
  knownCloses: NonNullable<MergeFacts["closes"]>;
  knownPrLabels: string[];
};

/** The reasons a pull request may not merge, and the notes that go with the decision. */
export type MergeReadiness = { code: number; reasons: string[]; notes: string[]; };

/** The outcome of an allowed claimed close, reported with its overrides and what still refuses. */
export type MergeOutcomeReport = { number: number; verdictCode: number; overridden: string[]; remaining: string[]; allowClaimedClose: string | null };

/** A pull request whose number is read from a status that carries it. */
export type ArmedPrNumber = { number: number };
