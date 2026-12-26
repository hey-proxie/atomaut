import type { Answerer, Source } from "./auto-answer.types.ts";

/** One past question: the ticket it was asked on, when, the question as the run wrote it, the item it named, the person's answer, and the sources the answerer would have read then. The person's answer is taken out of the sources, so the replay never scores a copy of the answer it is checking against. */
export type ReplayCase = Readonly<{
  ticket: string; askedAt: string; question: string; escalation?: string; personAnswer: string; sources: readonly Source[];
  /** The ticket's whole description as it stood when it was asked, for the never list: the `the ticket` source is cut to the answerer's budget. */
  description?: string;
}>;

/** What the judge said: whether the automatic answer agrees with the person's, and why. The reason is kept on each case, so a reviewer can check every verdict. */
export type Judgement = Readonly<{ agrees: boolean; why: string }>;

/** What the judge is asked with: the question, the person's answer and the automatic one. Throws when it cannot be asked. */
export type Judge = (question: string, personAnswer: string, autoAnswer: string) => Promise<Judgement>;

/** What came of one case: not tried (its item always reaches a person), parked (with why), or answered (with the answer, how sure, and the judge's verdict). */
export type CaseResult = Readonly<{ ticket: string; askedAt: string }> & (
  | Readonly<{ result: "not-tried"; why: string }>
  | Readonly<{ result: "parked"; why: string }>
  | Readonly<{ result: "answered"; answer: string; confidence: number; agrees: boolean; why: string }>);

/** The replay's score: how many cases there were, how many the answerer tried and answered, how many of those agreed, and whether that meets the bar. */
export type ReplayScore = Readonly<{ cases: number; tried: number; answered: number; agreed: number; agreement: number | null; meetsBar: boolean }>;

/** What one case's result says for the score: its result, and whether the answer agreed when it was answered. */
export type Scored = Readonly<{ result: CaseResult["result"]; agrees?: boolean }>;

/** What the replay asks with: the answerer and its model, the judge, and the threshold. */
export type ReplayDependencies = Readonly<{ ask: Answerer; model: string; judge: Judge; threshold: number }>;

/** The judge's reply as read before it is checked: any of its fields may be missing or of another type. */
export type JudgeReply = { agrees?: unknown; why?: unknown };

/** The result a replay stores beside its set: when and how it ran, every case's result, the score and its verdict. */
export type ReplayResult = Readonly<{ ranAt: string; sha: string; model: string; judgeModel: string; threshold: number; capped: boolean; score: ReplayScore; verdict: string; results: readonly CaseResult[] }>;

/** One case as the checked-in result shows it: its ticket, when it was asked, what came of it, and, when answered, how sure the answerer was and whether it agreed. No question, answer or reason. */
export type PublicCase = Readonly<{ ticket: string; askedAt: string; result: CaseResult["result"]; confidence?: number; agrees?: boolean }>;

/** The result as it is checked in to the public repository: the full one without any text from the tickets, the answers or the judge. */
export type PublicResult = Omit<ReplayResult, "results"> & Readonly<{ results: readonly PublicCase[] }>;

/** Whether the token cap is reached, asked before each case is replayed. */
export type SpentCheck = () => boolean;

/** One judged answer: the question, the person's answer and the automatic one, and the judge that checks them. */
export type JudgeCall = Readonly<{ question: string; personAnswer: string; answer: string; judge: Judge }>;
