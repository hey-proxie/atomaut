import type { GhRunInRepository, LineSink } from "../../index.types.ts";

/** One `gh` call waiting to be asked: its arguments, and the repository it is aimed at. */
export type ReadCall = { args: string[]; repo: string | undefined; };

/** One answer of a batch: the standard output of a call, or the refusal of one that failed. */
export type BatchAnswer = { stdout: string; } | { failed: true; stdout: string; stderr: string; status: number | null; code?: string; };

/** The answer of a batch that refused its call. */
export type FailedBatchAnswer = Extract<BatchAnswer, { failed: true; }>;

/** The shape an answer must have to be kept in the read memo: its standard output, with a refusal marked `failed`. */
export type AnswerShape = { stdout: string; } | { failed: true; stdout: string; };

/** Asks a list of calls together, and answers them in the same order. */
export type BatchRunner = (calls: ReadCall[]) => BatchAnswer[];

/** A reader: it is given the `gh` stand-in its calls go through, and returns what it reads. */
export type RunReader<T> = (run: GhRunInRepository) => T;

/** The options of `readWithFirstWaveTogether`: the `gh` stand-in, the batch seam and where the notes go. */
export type FirstWaveOptions = { run?: GhRunInRepository; batch?: BatchRunner | undefined; log?: LineSink; };

/** What a `gh` call of the open rows list asks: its label (`null` for the whole list), its page size and the fields it asks of each row. */
export type OpenRowsList = { label: string | null; limit: number; fields: string[]; };

/** A folded call: the key of the whole open list it is made from, that list's request, and the call itself. */
export type DerivedCall = { from: string; list: OpenRowsList; call: ReadCall; };

/** The folded calls of a batch, by their own key. */
export type DerivedCalls = Map<string, DerivedCall>;

/** The whole open list of one repository: the key of the call that asked it, and what it asked. */
export type WholeOpenList = { key: string; list: OpenRowsList; };

/** The fields a GraphQL selection asks of its row, and the word still being read when the text ended. */
export type TopLevelWords = { names: string[]; word: string; };

/** The answers of a batch, with the calls that must still be sent, where each was sent, and which call was sent for each key. */
export type HeldAnswers<A> = { answers: (A | undefined)[]; sentAt: Map<string, number>; toSend: number[]; };

/** The arguments of `planSend`: the key of one call, its place, the places sent by key and the places to send. */
export type PlanSendInput = { key: string | null; at: number; sentAt: Map<string, number>; toSend: number[]; };

/** The inputs of `askTogether`: the calls still to ask, the batch seam, the answers so far by key and where the note goes. */
export type AskTogetherInput = { calls: ReadCall[]; batch: BatchRunner; waiting: Map<string, unknown>; log: LineSink; };

/** The calls a first wave sends, and the folded calls answered from a list among them. */
export type FoldedCalls = { send: ReadCall[]; derived: DerivedCalls; };

/** The sender of a batch: given the calls that are not answered from memory, in order, it returns their answers. */
export type BatchSend<A extends AnswerShape> = (sent: ReadCall[]) => A[];
