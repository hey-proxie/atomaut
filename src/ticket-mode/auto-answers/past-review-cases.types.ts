import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { Source } from "../decisions/auto-answer.types.ts";
import type { ReviewCase } from "../decisions/auto-answer-replay.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { BodyRead, PostedAsk, SessionAnswer } from "./past-cases.types.ts";

/** A past question's ticket and sources as they stood, or why it is left out. */
export type SourcesThen = Readonly<{ description: string; sources: readonly Source[] }> | Readonly<{ left: string }>;

/** One reviewer's ask left out of the set, and why. */
export type LeftOutAsk = Readonly<{ ticket: string; kind: "review"; why: string }>;

/** What the collector reads a reviewer's asks against: the plans' settings, the session's answers, and the tracker, the sources and the code host. */
export type ReviewReads = Readonly<{
  context: PoolContext;
  sessions: readonly SessionAnswer[];
  ticketOf: (key: string) => Promise<Ticket | null>;
  sourcesThen: (asked: PostedAsk) => Promise<SourcesThen>;
  pullBody: (url: string) => BodyRead;
}>;

/** A posted ask with what its plan says: whether it could be read, and the decisions it records. */
export type ReviewAsk = Readonly<{ posted: PostedAsk; isPlanRead: boolean; planDecisions: string | null }>;

/** An ask a person answered, with what stood when it was asked. */
export type AnsweredAsk = ReviewAsk & Readonly<{ answer: string; stood: Extract<SourcesThen, { description: string }> }>;

/** What came of one ask: a case to replay, or why it is left out. */
export type AskOutcome = Readonly<{ replayed: ReviewCase }> | Readonly<{ left: LeftOutAsk }>;

/** The asks to replay, and those left out. */
export type ReviewCases = Readonly<{ cases: readonly ReviewCase[]; left: readonly LeftOutAsk[] }>;
