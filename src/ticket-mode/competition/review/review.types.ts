/**
 * Types of one reviewer of a competition: what it is asked, what it claims, and what its evidence is checked against.
 */
import type { Launcher } from "../../../ticket-eval/run/run.types.ts";
import type { CandidateName, Finding } from "../competition.types.ts";

/** What a reviewer offers as evidence of one finding, as it wrote it. */
export type Evidence =
  | Readonly<{ kind: "command"; command: string }>
  | Readonly<{ kind: "check"; check: string }>
  | Readonly<{ kind: "contract"; ticketQuote: string; diffQuote: string }>;

/** One finding as a reviewer claimed it, of the candidate it names, before anything is checked. */
export type Claim = Readonly<{ candidate: CandidateName; summary: string; evidence: Evidence | null }>;

/** What a reviewer's findings answer holds: its claims, and the numbers of the earlier findings it confirms. */
export type Claimed = Readonly<{ claims: readonly Claim[]; confirms: readonly string[] }>;

/** How a command ended on a tree. `unknown` proves nothing: it ran past its time, was stopped or was killed. */
export type Outcome = "passed" | "failed" | "unknown";

/** What the stage knows about the candidates, which evidence is checked against. */
export type Facts = Readonly<{
  /** The ticket and its plan, as the reviewer read them. */
  task: string;
  /** A candidate's diff, as the reviewer read it. */
  diffOf: (candidate: CandidateName) => string;
  /** Runs `command` on the starting tree with the candidate's patch applied, or on the starting tree alone for null. */
  runs: (candidate: CandidateName | null, command: string) => Promise<Outcome>;
  /** Each check recorded of a candidate, by name, and whether it passed. */
  checksOf: (candidate: CandidateName) => Readonly<Record<string, boolean>>;
}>;

/** One report of findings, by the number of the reviewer that gave it. */
export type Report = Readonly<{ reviewer: number; findings: readonly Finding[] }>;

/** What one program of a reviewer is asked: its words, the empty folder it starts in and its limits. */
export type Prompted = Readonly<{ folder: string; prompt: string; maxUsd: number; timeoutMs: number }>;

/** What one program of a reviewer printed, null when it gave no answer, and what it used, each figure null when it did not say. */
export type Said = Readonly<{ said: string | null; usd: number | null; tokens: number | null }>;

/** What asks one program of a reviewer. */
export type Reviewer = (asked: Prompted) => Promise<Said>;

/** What makes the reviewer that runs `model`, starting its programs with `launch`. */
export type ReviewerOf = (model: string, launch: Launcher) => Reviewer;

/** What one reviewer's answers are made with. */
export type ReviewHost = Facts &
  Readonly<{
    /** Asks one program of this reviewer, which may spend `maxUsd`. */
    ask: (prompt: string, maxUsd: number) => Promise<Said>;
    /** The words that would tell a candidate's maker, taken out of all a reviewer reads. */
    hide: readonly string[];
    /** A number from 0 up to 1, which orders the candidates. */
    random: () => number;
    /** The folder the reviewers' answers are kept in, which no reviewer is given. */
    folder: string;
  }>;

/** What the programs of one reviewer have used so far. */
export type Tally = { usd: number | null; tokens: number | null };

/** What the findings question shows: the task, the two diffs in their order and the earlier findings. */
export type Shown = Readonly<{ task: string; diffs: readonly string[]; order: readonly CandidateName[]; earlier: readonly Finding[] }>;

/** What a command's or a contract's check of a finding showed. */
export type Proof = Readonly<{ shown: string; isProven: boolean; quote?: string }>;

export type ContractEvidence = Extract<Evidence, { kind: "contract" }>;

/** The reviewers that report one broken contract of one candidate. */
export type Supporters = Readonly<{ candidate: CandidateName; by: Set<number> }>;

/** The object of findings a reviewer's answer holds, not yet read entry by entry. */
export type FindingsAnswer = Readonly<{ findings: readonly unknown[]; confirms?: unknown }>;

/** What asks one program of a reviewer with `prompt`, and answers what it said, its cost counted. */
export type Asking = (prompt: string) => Promise<string | null>;

/** The model and effort every question of a live reviewer is asked with. */
export type Asker = Readonly<{ model: string; effort: string }>;

/** What each program of a test's reviewer prints. */
export type Answers = Readonly<Partial<Record<"findings" | "first" | "second", string | null>>>;

/** What a test's reviewer reports in a round. */
export type Claiming = (round: number, reviewer: number) => Finding[];
