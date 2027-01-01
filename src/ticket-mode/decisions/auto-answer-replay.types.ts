import type { Prompt } from "../auto-answers/answer-question.types.ts";
import type { Answerer, Source } from "./auto-answer.types.ts";

/** The two kinds of question, each scored and turned on by itself (HEY-52): a run's own, and a reviewer's `needs a decision`. */
export type Kind = "run" | "review";

/** What every past question holds: the ticket it was asked on, when, the person's answer, and the sources the answerer would have read then. The person's answer is taken out of the sources, so the replay never scores a copy of the answer it is checking against. */
type PastCase = Readonly<{ ticket: string; askedAt: string; personAnswer: string; sources: readonly Source[] }>;

/** A run's own past question, as the run wrote it, with the item it named: "" when it named none, absent when that was not stored. */
export type RunCase = PastCase & Readonly<{
  kind: "run"; question: string; escalation?: string;
  /** The ticket's whole description as it stood when it was asked, for the never list: the `the ticket` source is cut to the answerer's budget. */
  description?: string;
}>;

/** A reviewer's past `needs a decision`: the verdict as posted, the plan's decisions it was about (null when the plan records none), and the ticket as it stood. */
export type ReviewCase = PastCase & Readonly<{ kind: "review"; url: string; verdict: string; planDecisions: string | null; description: string }>;

export type ReplayCase = RunCase | ReviewCase;

/** What the judge said: whether the automatic answer agrees with the person's, and why. The reason is kept on each case, so a reviewer can check every verdict. */
export type Judgement = Readonly<{ agrees: boolean; why: string }>;

/** What the judge is asked with: the question, the person's answer and the automatic one. Throws when it cannot be asked. */
export type Judge = (question: string, personAnswer: string, autoAnswer: string) => Promise<Judgement>;

/** What came of one case: not tried (its item always reaches a person), parked (with why), or answered (with the answer, how sure, and the judge's verdict). */
export type CaseResult = Readonly<{ ticket: string; askedAt: string; kind: Kind }> & Outcome;

/** What a replayed question came to. */
export type Outcome =
  | Readonly<{ result: "not-tried"; why: string }>
  | Readonly<{ result: "parked"; why: string }>
  | Readonly<{ result: "answered"; answer: string; confidence: number; agrees: boolean; why: string }>;

/** The replay's score: how many cases there were, how many the answerer tried and answered, how many of those agreed, and whether that meets the bar. */
export type ReplayScore = Readonly<{ cases: number; tried: number; answered: number; agreed: number; agreement: number | null; meetsBar: boolean }>;

/** What one case's result says for the score: its result, and whether the answer agreed when it was answered. */
export type Scored = Readonly<{ result: CaseResult["result"]; agrees?: boolean }>;

/** One kind's score and the line that says it. */
export type KindScore = Readonly<{ score: ReplayScore; verdict: string }>;

/** Each kind's score, apart. */
export type KindScores = Readonly<Record<Kind, KindScore>>;

/** What the replay asks with: the answerer and its model, the judge, and the threshold. */
export type ReplayDependencies = Readonly<{ ask: Answerer; model: string; judge: Judge; threshold: number }>;

/** The judge's reply as read before it is checked: any of its fields may be missing or of another type. */
export type JudgeReply = { agrees?: unknown; why?: unknown };

/** The result a replay stores beside its set: when and how it ran, every case's result, the score and its verdict. */
export type ReplayResult = Readonly<{ ranAt: string; sha: string; model: string; judgeModel: string; threshold: number; capped: boolean; kinds: KindScores; results: readonly CaseResult[] }>;

/** One case as the checked-in result shows it: its ticket, when it was asked, what came of it, and, when answered, how sure the answerer was and whether it agreed. No question, answer or reason. */
export type PublicCase = Readonly<{ ticket: string; askedAt: string; kind: Kind; result: CaseResult["result"]; confidence?: number; agrees?: boolean }>;

/** The result as it is checked in to the public repository: the full one without any text from the tickets, the answers or the judge. */
export type PublicResult = Omit<ReplayResult, "results"> & Readonly<{ results: readonly PublicCase[] }>;

/** Whether the token cap is reached, asked before each case is replayed. */
export type SpentCheck = () => boolean;

/** A past question the gates let through: what the model is asked, and against what. */
export type Gated = Readonly<{ question: string; escalation?: string; ticket: string; sources: readonly Source[]; prompt: Prompt; evidence: string | null }>;

/** A past question ready for the model, or why it is never put to it. */
export type GateResult = Readonly<{ asked: Gated; recorded?: string }> | Readonly<{ barred: string }>;

/** One judged answer: the question, the person's answer and the automatic one, and the judge that checks them. */
export type JudgeCall = Readonly<{ question: string; personAnswer: string; answer: string; judge: Judge }>;

/** A result as each kind is scored from it. */
export type KindScored = Scored & Readonly<{ kind: Kind }>;

/** What holds a replay back: the token cap, and how many cases run at once. */
export type ReplayLimits = Readonly<{ isSpent?: SpentCheck; jobs?: number }>;

/** A past question the gates let through. */
export type Passed = Extract<GateResult, { asked: Gated }>;
