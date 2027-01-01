/**
 * Types of a competition: two builds of one ticket in sandboxes, and the rules that choose between them.
 */
import type { Field } from "../../ticket-eval/fields.types.ts";

export type CandidateName = "a" | "b";

/** What `tickets.competitive` limits one competition to. There are always two builders. */
export type Limits = Readonly<{ reviewers: number; maxReviewRounds: number; maxUsd: number; maxMinutes: number }>;

/** What one builder came to: a change, with whether the repository's check passed on it, no finished change, or a provider that could not be reached. */
export type Built =
  | Readonly<{ kind: "built"; isCheckPassed: boolean; changedLines: number; patch: string }>
  | Readonly<{ kind: "unfinished" }>
  | Readonly<{ kind: "lost" }>;

/** One finding about a candidate, with what the stage's check of its evidence showed. `quote` is the words of the task a contract finding names, kept only when both its quotes were found. */
export type Finding = Readonly<{ candidate: CandidateName; summary: string; evidence: "command" | "check" | "contract" | "none"; shown: string; isProven: boolean; quote?: string }>;

/**
 * One reviewer's answer in one round. `picked` is null when the reviewer could not be asked; `blocks` names each candidate it proved a blocking finding on by
 * itself. A contract finding blocks only with the other reviewers' support.
 */
export type Reviewed = Readonly<{ picked: CandidateName | "tie" | null; blocks: readonly CandidateName[]; findings?: readonly Finding[] }>;

/** What a program answered and what it used, each figure null when it did not say. */
export type Used<Answer> = Readonly<{ answer: Answer; usd: number | null; tokens: number | null; note?: string }>;

export type Ending = Used<Built | Reviewed> & Readonly<{ ms: number }>;

/** One builder or reviewer that was started, with the dollars it was given. `end` stays null for one that was lost, which keeps its whole share counted. */
export type Program = { key: string; shareUsd: number; end: Ending | null };

/** How a competition ends: one candidate is handed to the ordinary run, a person decides, the ordinary run starts with nothing, or the ticket was removed. */
export type Result =
  | Readonly<{ kind: "winner"; candidate: CandidateName; patch: string; reason: string }>
  | Readonly<{ kind: "person" | "ordinary" | "cancelled"; reason: string }>;

/** The competition as it is kept on disk, written before and after each program, so a restart forgets no dollar and no answer. */
export type StageRecord = { version: 1; starts: number; startedAt: number; programs: Program[]; result: Result | null };

export type BuildAsk = Readonly<{ candidate: CandidateName; shareUsd: number; signal: AbortSignal }>;

export type ReviewAsk = Readonly<{ round: number; reviewer: number; candidates: readonly CandidateName[]; earlier: readonly Finding[]; shareUsd: number; signal: AbortSignal }>;

/** What runs a competition: where its record is, its limits, the switch, the clock, the ticket's removal and the programs it starts. */
export type Stage = Readonly<{
  recordPath: string;
  limits: Limits;
  /** Whether the strategy is still on. Read before anything is started and before a result is answered. */
  isOn: () => boolean;
  now: () => number;
  cancelled: AbortSignal;
  /** Whether the unchanged starting tree passes the check the candidates will be held to. */
  checkStart: () => Promise<boolean>;
  build: (ask: BuildAsk) => Promise<Used<Built>>;
  review: (ask: ReviewAsk) => Promise<Used<Reviewed>>;
}>;

/** A builder or reviewer to start, by the name its answer is kept under. */
export type Ask = Readonly<{ key: string; start: (shareUsd: number) => Promise<Used<Built | Reviewed>> }>;

/** The programs asked for together, and the dollars each may spend, worked out for the number still to start. */
export type Batch = Readonly<{ asks: readonly Ask[]; shareOf: (record: StageRecord, toStart: number) => number }>;

/** A batch's answers, in the order asked, each undefined that was never started. `stop` ends the competition; `spent` says which limit let no more start. */
export type Answered = Readonly<{ answers: readonly (Built | Reviewed | undefined)[]; stop?: Result; spent?: string }>;

/** A qualifying candidate: the size of its change and its patch. */
export type Candidate = Readonly<{ name: CandidateName; changedLines: number; patch: string }>;

/** What a round of reviews left: the candidates with no proven blocking finding, the answers, and whether a round may follow. */
export type Round = Readonly<{ standing: readonly Candidate[]; reviews: readonly Reviewed[]; isLast: boolean }>;

/** What one part of `maxUsd` is: the programs whose name starts with `prefix`, the dollars they share and the whole cap. */
export type Part = Readonly<{ prefix: "build" | "review"; partUsd: number; maxUsd: number }>;

/** The programs a batch still has to start, and the dollars each is given. */
export type Starting = Readonly<{ toStart: readonly Ask[]; shareUsd: number }>;

/** One program being started: what starts it, and its entry in the record. */
export type Running = Readonly<{ ask: Ask; program: Program }>;

/** The round about to be asked: what the builders answered and the candidates still compared. */
export type RoundAsked = Readonly<{ builds: readonly (Built | undefined)[]; standing: readonly Candidate[]; round: number }>;

/** A record that could not be read, and why. */
export type Unread = Readonly<{ unread: string }>;

/** What a competition used, the loser's included. */
export type Cost = Readonly<{ usd: number; tokens: number; ms: number }>;

/** A value read from the record that says which kind it is. */
export type Kinded = Readonly<{ kind?: unknown }>;

/** The fields each kind of a value holds. */
export type Shapes = Readonly<Record<string, Readonly<Record<string, Field>>>>;
