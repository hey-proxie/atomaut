import type { RunPlan } from "../../ticket-eval/plan.types.ts";
import type { Results } from "../../ticket-eval/results.types.ts";
import type { BriefAsk, CandidateAsk, MadeCandidate } from "./candidate.types.ts";
import type { Evaluator } from "./evaluator.types.ts";
import type { Candidate, Mode, Verdict } from "./ledger.types.ts";
import type { RankedProblem, RankInput } from "./rank.types.ts";
import type { Board } from "./sources.types.ts";
import type { Ending } from "./verdict.types.ts";

/** What a person asks to be tried. `maxUsd` is null for a simulated attempt; `repo` and `plan` are null for the installed tool's checkout and the default plan. */
export type ProposalAsk = Readonly<{ fingerprint: string; patch: string; hypothesis: string; days: number; plan: string | null; repo: string | null; maxUsd: number | null }>;

export type ProposeDependencies = Readonly<{ board: Board; now: () => number; evaluator: Evaluator; toolRoot: string; candidates?: Candidates }>;

/** What makes a candidate and compares the two briefs: git and the versions' own programs, or a test's stand-in. */
export type Candidates = Readonly<{ make: (ask: CandidateAsk) => MadeCandidate; writesAnotherBrief: (ask: BriefAsk) => Promise<boolean> }>;

export type Chosen = Readonly<{ problem: RankedProblem; input: RankInput }>;

export type Attempting = Readonly<{ ask: ProposalAsk; dependencies: ProposeDependencies; chosen: Chosen; plan: RunPlan; planText: string; evidence: readonly string[]; cases: readonly string[] }>;

/** How an attempt ended, what it cost and whether any trial was run; `results` are there when the evaluator answered. */
export type Outcome = Ending & Readonly<{ costUsd: number | null; ran: boolean; results?: Results }>;

/** `proposal.json`. */
export type Proposal = Readonly<{
  v: 1;
  id: string;
  at: number;
  problem: Readonly<{ fingerprint: string; label: string; tickets: number }>;
  hypothesis: string;
  base: string;
  candidate: string;
  path: string;
  mode: Mode;
  verdict: Verdict;
  reason: string;
  costUsd: number | null;
  cases: readonly string[];
  evidence: readonly string[];
}>;

/** An attempt's name and folder. */
export type Place = Readonly<{ id: string; folder: string }>;

/** An attempt whose start line is written. */
export type Started = Place & Readonly<{ made: MadeCandidate; inputs: string }>;

/** An outcome with the plan that judges its results. */
export type Judged = Readonly<{ outcome: Outcome; plan: RunPlan }>;

/** Whether any trial of an attempt was started, and what the attempt was made of. */
export type Trials = Readonly<{ isRun: boolean; inputs: string }>;

/** What the limits judge a live attempt by: its patch on its problem, and all it is made of. */
export type LiveCandidate = Candidate & Readonly<{ inputs: string }>;
