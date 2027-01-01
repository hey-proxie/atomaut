import type { RunPlan } from "../../ticket-eval/plan.types.ts";
import type { Results } from "../../ticket-eval/results.types.ts";
import type { ImprovementSettings } from "../settings/index.types.ts";
import type { Author, Draft } from "./author.types.ts";
import type { Addition, BriefAsk, CandidateAsk, CloneAsk, MadeCandidate, OpenClone } from "./candidate.types.ts";
import type { Evaluator } from "./evaluator.types.ts";
import type { Candidate, Mode, Verdict } from "./ledger.types.ts";
import type { RankedProblem, RankInput } from "./rank.types.ts";
import type { Board } from "./sources.types.ts";
import type { Ending } from "./verdict.types.ts";

/**
 * What a person asks to be tried. `patch` is null for one a model writes, with its hypothesis; `maxUsd` is null for a simulated attempt; `repo` and `plan` are null for the installed tool's
 * checkout and the default plan.
 */
export type ProposalAsk = Readonly<{ fingerprint: string; patch: string | null; hypothesis: string; days: number; plan: string | null; repo: string | null; maxUsd: number | null }>;

/** `settings` reads `tickets.improvements` at each call, from the board's host file when not given; `author` is the host's model when not given. */
export type ProposeDependencies = Readonly<{
  board: Board; now: () => number; evaluator: Evaluator; toolRoot: string; candidates?: Candidates; settings?: () => ImprovementSettings | undefined; author?: Author;
}>;

/** What makes a candidate and compares the two briefs: git and the versions' own programs, or a test's stand-in. */
export type Candidates = Readonly<{
  make: (ask: CandidateAsk) => MadeCandidate;
  open: (ask: CloneAsk) => OpenClone;
  insert: (opened: OpenClone, addition: Addition) => MadeCandidate;
  writesAnotherBrief: (ask: BriefAsk) => Promise<boolean>;
}>;

/** What the setting is read through: an attempt's, or a publication's. */
export type SettingsAsk = Readonly<{ dependencies: Pick<ProposeDependencies, "board" | "settings"> }>;

export type Chosen = Readonly<{ problem: RankedProblem; input: RankInput }>;

/** `maxUsd` is what the attempt may spend, the setting's when it is lower than what was asked; `perWeek` the live attempts that may start in 7 days. */
export type Attempting = Readonly<{
  ask: ProposalAsk; dependencies: ProposeDependencies; chosen: Chosen; plan: RunPlan; planText: string; evidence: readonly string[]; cases: readonly string[]; maxUsd: number | null; perWeek: number;
}>;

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
  /** Null when no patch was made. */
  candidate: string | null;
  path: string;
  writer: "person" | "model";
  mode: Mode;
  verdict: Verdict;
  reason: string;
  costUsd: number | null;
  cases: readonly string[];
  evidence: readonly string[];
}>;

/** An attempt's name and folder. */
export type Place = Readonly<{ id: string; folder: string }>;

/** What an attempt starts from: a person's candidate, or the clone a model's patch will go in. */
export type From = Readonly<{ made: MadeCandidate } | { opened: OpenClone }>;

/** A candidate being tried: `assumedUsd` is there for a model's patch, and is what its question is taken to have cost. */
export type Trying = Readonly<{ folder: string; made: MadeCandidate; hypothesis: string; assumedUsd?: number }>;

/** What a start is known by: its base, the commit it is so far, and its patch's hash, empty while a model has yet to write it. */
export type Identity = Readonly<{ base: string; revision: string; patchHash: string }>;

/** What a live attempt is held to at `now`. */
export type Limits = Readonly<{ now: number; perWeek: number }>;

/** An attempt whose start line is written. */
export type Started = Place & Readonly<{ from: From; base: string; inputs: string }>;

/** What a model is asked to write a patch in. */
export type Writing = Place & Readonly<{ attempting: Attempting; candidates: Candidates; opened: OpenClone }>;

/** A candidate to try, what writing it spent, null when the model did not say, and what is assumed of it. */
export type Drafted = Readonly<{ made: MadeCandidate; hypothesis: string; spentUsd: number | null; assumedUsd: number }>;

/** How an attempt ended with no patch to try. */
export type Stopped = Readonly<{ made: null; hypothesis: string; outcome: Outcome }>;

/** A model's patch to try, or how the attempt ended without one. */
export type Written = Drafted | Stopped;

/** What a question cost, null when the model did not say, and what it answered when that could be read. */
export type Asked = Readonly<{ spentUsd: number | null; draft?: Draft }>;

/** How an attempt ended, on the candidate it made, when it made one. */
export type Finished = Readonly<{ made: MadeCandidate | null; hypothesis: string; outcome: Outcome }>;

/** An outcome with the plan that judges its results. */
export type Judged = Readonly<{ outcome: Outcome; plan: RunPlan }>;

/** Whether an attempt spent anything, and what it was made of. */
export type Trials = Readonly<{ isRun: boolean; inputs: string }>;

/** What the limits judge a live attempt by: its patch on its problem, and all it is made of. */
export type LiveCandidate = Candidate & Readonly<{ inputs: string }>;
