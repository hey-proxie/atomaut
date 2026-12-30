import type { Unreadable } from "../lib/unreadable.types.ts";
import type * as deliverOrQueueModule from "../prompt-session/deliver-or-queue.ts";
import type * as stanceModule from "../prompt-session/stance-declaration.ts";
import type { Chairman } from "./answers.types.ts";
import type { REROUTED } from "./converse.ts";
import type { LedgerHandle } from "./ledger/ledger.types.ts";

/** Where the queue file is, herdr's roster, and the recipients typed into while working: what every attempt at a recipient reads. */
export type Route = { queuePath: string | undefined; agents: () => AgentRoster; live: readonly string[]; until?: AbortSignal; };

/** One order's route: `Route`, and the sender line it goes under. */
export type SentRoute = Route & { sender: string; };

/** Who an order is for, and its text. */
export type Delivery = { recipient: string; text: string; };

/** When an order was received, and why it came to the fallback and not to the liaison, when it did. */
export type Timing = { receivedAt: number; note: string | null; };

/** One line of the agents roster: its label and its status. */
export type AgentRow = { label: string; status: string; };

/** The roster of herdr seats, or why it cannot be read. */
export type AgentRoster = AgentRow[] | Unreadable;

/** The ledger a converse writes its lines to. */
export type ConverseLedger = Pick<LedgerHandle, "append">;

/** A message the converse sends to the chairman, and the reply it answers, if any. */
export type OutgoingMessage = { text: string; replyTo?: string; };

/** What sending a message gives back: the ref the message was sent under. */
export type SentMessage = { messageRef: string; };

/** The options of `createConverse`: who the chairman is, where the queue file is, and the seams it takes. */
export type ConverseOptions = {
  chairman: Chairman; queuePath?: string; ledger: ConverseLedger;
  send: (message: OutgoingMessage) => Promise<SentMessage>; maxText?: number;
  agents?: () => AgentRoster; now?: () => number; queue?: QueuePort; live?: readonly string[]; until?: AbortSignal; spoken?: boolean; acknowledges?: boolean;
};

/** The state a converse is built from: every field of `ConverseOptions`, with its defaults applied. */
export type ConverseStateFields = {
  chairman: Chairman; queuePath?: string; ledger: ConverseLedger;
  send: (message: OutgoingMessage) => Promise<SentMessage>; maxText: number; agents: () => AgentRoster;
  now: () => number; queue: QueuePort | undefined; live: readonly string[]; until: AbortSignal | undefined; spoken: boolean; acknowledges: boolean;
};

/** The sender a message from a provider's identity carries: `from`, when the provider names one. */
export type HeardFrom = { from?: string; };

/** Whether the liaison speaks and acknowledges, as the converse is told. */
export type ConverseCapabilities = { spoken?: boolean; acknowledges?: boolean };

/** An order for the liaison: its text, and the message it answers. */
export type LiaisonOrder = { text: string; messageRef: string; };

/** The outcome of an order for the liaison: whether somebody took it, what was said of it, and who holds it. */
export type LiaisonOrderOutcome = { queued: boolean; say: string; handoff: string | null; taker: string | null; told: string | null; };

/** The words an order is typed as, given the note the queue attaches (null when there is none). */
export type OrderWords = (note: string | null) => string;

/** What the queue said of one submitted message: its verdict, how it was delivered, who took it, and the refusals. */
export type SubmitVerdict = { verdict: "delivered" | "queued" | typeof REROUTED | "refused" | "unverified"; delivery: "delivered" | "queued" | null; taker: string | null; handoff: string | null; refusals: string[]; };

/** The result of telling the chairman something: the ref it was sent under, or the error that stopped it. */
export type TellResult = { ref: string | null; error: unknown; };

/** The result of one attempt at a recipient: its verdict, the queue's reason, and the handoff id when it was queued. */
export type AttemptResult = { verdict: "delivered" | "queued" | "refused" | "unverified"; reason: string | null; handoff: string | null; };

/** The result of one dispatch to the queue: its exit code and what it wrote to stderr. */
export type DispatchResult = { code: number; stderr: string; };

/** What typing or queueing one order needs from the route and the roster. */
export type TypeOrQueueFields = { queuePort: QueuePort; delivery: Delivery; route: SentRoute; roster: ReturnType<Route["agents"]>; path: string; };

/** A thunk whose result is kept with what it wrote to stderr meanwhile. */
/** A thunk, as a capture runs it. */
export type CapturedRun<T> = () => T;

/** The result of a thunk and what it wrote to stderr meanwhile. */
export type CapturedStderr<T> = { value: T; stderr: string; };

/** The callback a stream write is given, which the caller calls once the write is done. */
export type WriteCallback = () => void;

/** The options of `spokenProvenanceText`: the note the chairman's text carries, and whether it is acknowledged. */
export type ProvenanceOptions = { note: string | null; acknowledges?: boolean };

/** The seat's herdr session name, read per order. */
export type SeatSession = () => string;

/** The fields a queued order takes for its herdr session: its label, session and transcript folder. */
export type HerdrOrder = { label: string; session?: string; contextRoot?: string };

/** Where a host types its orders: the seat session, and the liaison's transcript folder when there is one. */
export type HostSession = { seatSession: () => string; liaisonRoot: string | undefined };

/** The delivery of one order to a queue, given the order: its result. */
export type OrderPrompt<Order, Answer> = (order: Order) => Answer;

/** The body of a converse test: a function that may run asynchronously. */
export type TestBody = () => void | Promise<void>;

/**
 * The prompt queue a chat message is typed into or queued on: `promptOrQueue` and the constants it reports, with the seams a test replaces.
 */
export type QueuePort = {
  /** Types the order into a seat that is between tasks (`run` is herdr), and queues it for one that is not. */
  promptOrQueue: typeof deliverOrQueueModule.promptOrQueue; run: (arguments_: string[]) => string;
  /** The seams `promptOrQueue` takes (`sleep`, `checkout`, `contextRoot`, `clock`), for a test. */
  delivery?: Partial<Parameters<typeof deliverOrQueueModule.promptOrQueue>[0]>;
  /** Starts every refusal of the queue, which is how a refusal is told from an order that WENT and came back with a caution (a refused `/clear`). */
  NOT_QUEUED_PREFIX: string; attributed: (text: string, sender: string | null) => string;
  handoffId: (session: string, prompt: string) => string; readHandoffs: (path: string) => { id: string; session: string; prompt: string }[];
  EXIT: { OK: number; REFUSED: number; QUEUED: number }; STANCE: typeof stanceModule.STANCE; defaultQueuePath?: () => string;
  /** Deliver what `queuePath` holds for `recipient` as soon as its seat is free. It returns at once and reports on the listener's log; an aborted `until` ends the wait. */
  drainWhenFree?: (recipient: string, queuePath: string, until?: AbortSignal) => void | Promise<void>;
};
