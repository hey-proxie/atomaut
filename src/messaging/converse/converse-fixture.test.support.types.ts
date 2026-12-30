import type * as deliverOrQueueModule from "../../prompt-session/deliver-or-queue.ts";
import type * as exitCodesModule from "../../prompt-session/exit-codes.ts";
import type * as depthModule from "../../prompt-session/queue-depth-refusals.ts";
import type * as queueOrderModule from "../../prompt-session/queue-order.ts";
import type * as identityModule from "../../prompt-session/sender-identity.ts";
import type * as stanceModule from "../../prompt-session/stance-declaration.ts";
import type * as handoffQueueModule from "../../ticket-mode/seat-prompt/handoff-queue.ts";
import type { createConverse } from "../converse.ts";
import type { QueuePort } from "../converse.types.ts";
import type { Handled } from "../inbound.types.ts";
import type { createLedger, readLedgerLines } from "../ledger/ledger.ts";
import type { createFakeProvider } from "../providers/fake-provider.ts";
import type { harness } from "./converse-fixture.test.support.ts";

/** The seats the agents() call reports: each one's label and status. */
export type Roster = { label: string; status: string; }[];

/** How a message is written to the chairman's phone: it returns the ref the phone gave the message. */
export type Send = (message: { text: string; replyTo?: string; }) => Promise<{ messageRef: string; }>;

/** The settings of one run of the harness, each optional. */
export type RunOptions = { queue?: QueuePort; roster?: Roster; send?: Send; live?: readonly string[]; until?: AbortSignal; };

/** One run of the harness: what `harness` returns. */
export type Rig = ReturnType<typeof harness>;

/** The order `promptOrQueue` delivers. */
export type PromptOrder = Parameters<QueuePort["promptOrQueue"]>[0];

/** The order `queueOrLose` takes. */
export type QueueOrder = Parameters<typeof queueOrderModule.queueOrLose>[0];

/** The converse module as the tests hold it: created by `createConverse`. */
export type Converse = ReturnType<typeof createConverse>;

/** The accepted update the inbound core hands to the converse module. */
export type Accepted = Extract<Handled, { action: "forward" }>["accepted"];

/** The real queue's modules, as the tests load them. */
export type RealModules = { session: typeof identityModule & typeof stanceModule & typeof depthModule & typeof deliverOrQueueModule & typeof queueOrderModule & typeof exitCodesModule; wake: typeof handoffQueueModule; };

/** The outcome of loading the real queue: its modules, or the reason it would not load here. */
export type RealLoad = { port: RealModules; } | { reason: string; };

/** A line typed into a seat: the seat's label and the text. */
export type Delivery = { label: string; text: string; };

/** The fields of one order written to a queue file. */
export type OrderWrite = { path: string; label: string; text: string; sender: string | null; };

/** The body of a test: a function that may return a promise. */
export type TestBody = () => void | Promise<void>;

/** The name and the two ports a case group is registered with. */
export type CaseKit = {
  test: (name: string, body: TestBody) => void;
  ready: (more?: RunOptions) => Rig;
  queue: QueuePort;
  label: string;
};

/** The converse object as a JavaScript caller reaches it. */
export type JsConverse = { forward(accepted: unknown): ReturnType<Converse["forward"]>; orderLiaison: Converse["orderLiaison"]; deliverQueued: Converse["deliverQueued"]; };

/** One line of a ledger, as `readLedgerLines` reads it. */
export type LedgerLine = ReturnType<typeof readLedgerLines>[number];

/** The wiring a run's converse module is built from. */
export type Wiring = { queuePath: string; ledger: ReturnType<typeof createLedger>; clock: { at: number; }; events: string[]; provider: ReturnType<typeof createFakeProvider>; options: RunOptions; };

/** One order in a queue file, as `appendOrder` writes it. */
export type QueuedEntry = { id: string; session: string; prompt: string; queuedAt: number; decision: boolean; };

/** A function that returns a value of type T. */
export type Thunk<T> = () => T;
