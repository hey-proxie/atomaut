import type { Accepted } from "./inbound.types.ts";
import type { LedgerHandle, LedgerLine } from "./ledger/ledger.types.ts";
import type { Readers } from "./placeholders.types.ts";
import type { Walk } from "./sources/requests/steps.types.ts";
import type { createWalk } from "./watch/walk.ts";

export type RowRef = { repo: string; number: number };

/**
 * What answers need of GitHub. `readRow` is read fresh for every answer (never remembered); `removeLabel` must resolve
 * when the label is already absent, because a resumed answer may repeat it.
 */
export type GithubWriter = {
  readRow: (row: RowRef) => Promise<{ state: string; labels: string[]; comments: RowComment[] }>;
  comment: (row: RowRef, body: string) => Promise<void>;
  removeLabel: (row: RowRef, label: string) => Promise<void>;
  addLabel: (row: RowRef, label: string) => Promise<void>;
};

/**
 * The one thing a press may ask the organisation for: an order to the liaison. `converse.ts` is the only module that queues, so it builds this.
 * `say` is the queue's own words, for the LEDGER only; `taker` is who holds the order (the fallback when the liaison's queue refused) and `told` is what the chairman is told when it
 * went to the fallback.
 */
export type Orders = {
  liaison: (order: { text: string; messageRef: string }) => Promise<{ queued: boolean; say: string; handoff: string | null; taker: string | null; told: string | null }>;
};

/**
 * `clearKeyboard` is the bot message whose keyboard the caller takes off, or null: set when the message can no longer be answered, so a second press cannot happen. `actions` are the buttons the
 * reply's own message carries (a walk's next step), and `recordSent` is called with that message's ref once it is sent, so the ledger knows what a press under it is about.
 */
export type Answered = { action: "not-an-answer" }
  | { action: "reply"; reason: string; request: string | null; text: string; chatId: number; callbackQueryId: string | null; clearKeyboard: string | null;
      actions?: { label: string; data: string }[]; recordSent?: (messageRef: string) => void };

/** The line of the message a press is about, as far as a press reads it: the core's sent line, or a walk's step message. */
export type SentRequest = Pick<LedgerLine, "text"> & { key: string };

/** The ledger the presses read and write, as `createAnswers` is handed it. */
export type AnswerLedger = Pick<LedgerHandle, "append" | "read">;

export type Chairman = { userId: number; chatId: number; };

export type AnswersSetup = {
  ledger: AnswerLedger; github: GithubWriter; chairman: Chairman; answerLabel: string; now: () => number; orders?: Orders;
  readers?: Readers;
};

export type Walks = ReturnType<typeof createWalk>;

/** What the presses share with `createAnswers`: the ledger, GitHub, the clock, the liaison's port, and the walk reader when there is one. */
export type PressDependencies = {
  ledger: AnswerLedger; github: GithubWriter; answerLabel: string; now: () => number; orders: Orders | undefined;
  walks: Walks | undefined;
};

export type Press = { accepted: Accepted; request: string; ref: string; name: string; lines: LedgerLine[]; sent: SentRequest };

export type WalkPress = Press & { walk: Walk; row: RowRef; done: Set<string>; };

export type OrderPress = Press & { step: "explain" | "stuck"; walkStep?: number; stepCount?: number; };

export type Writing = { row: RowRef; request: string; ref: string; done: Set<string>; option: OptionChoice | null; text: string; };

export type GatedRow = Awaited<ReturnType<GithubWriter["readRow"]>>;

export type GatedPress = { accepted: Accepted; request: string; progress: RequestProgress; parsed: RowRef; name: string; ref: string; lines: LedgerLine[]; sent: SentRequest; };

export type RowFacts = { state: string; labels: string[]; };

export type ReplyFields = { accepted: Accepted; reason: string; request: string | null; text: string; clearKeyboard?: string; };

/** One option a button offers, or a recorded choice: its id and the label the chairman reads. */
export type OptionChoice = { id: string; label: string; };

/** A comment on a row, as the code host returns it. */
export type RowComment = { body: string; createdAt: string; authorAssociation?: string; };

/** The progress a request's answer has made: the steps already written, and the option it was answered with. */
export type RequestProgress = { done: Set<string>; option: string | null; };

/** The row as it is read fresh for a press, and whether the answer has already started on it. */
export type GatedReading = { current: GatedRow; started: boolean; };

/** The message a press sits under, as the ledger holds it: the accepted press, its request, the ledger's lines and the sent line. */
export type PressTarget = { accepted: Accepted; isButton: boolean; lines: LedgerLine[]; ref: string; sent: SentRequest; };

/** A press that carries an answer on: the press, the row as read, and the request's progress so far. */
export type CarryPress = { accepted: Accepted; isButton: boolean; started: boolean; progress: RequestProgress; current: GatedRow; request: string; ref: string; name: string; parsed: RowRef; lines: LedgerLine[]; sent: SentRequest; };

/** The three writes an answer makes, each a thunk, keyed by the step names. */
export type StepWrites = { comment: () => ReturnType<GithubWriter["comment"]>; "remove-label": () => ReturnType<GithubWriter["removeLabel"]>; "set-answer": () => ReturnType<GithubWriter["addLabel"]>; };

/** What writing the steps of one answer needs: the request, its message, how it was given, the option, the steps still to do, and the writes. */
export type WriteStepsRequest = { request: string; ref: string; via: string; option: OptionChoice | null; steps: string[]; writes: StepWrites; };

/** The fields of one ledger line for a step. */
export type StepLineFields = { request: string; ref: string; step: string; via: string; option: string | null; };

/** The fields of one order to the liaison: its lead, the message it was sent as, and the message's ref. */
export type OrderSend = { lead: string; sent: SentRequest; ref: string; };

/** The function that takes an accepted press and answers it, once the presses before it are done. */
export type AnswerPress = (accepted: unknown) => Promise<Answered>;
