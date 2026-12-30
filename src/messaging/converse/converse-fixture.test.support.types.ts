import type { createConverse } from "../converse.ts";
import type { QueuePort } from "../converse.types.ts";
import type { Handled } from "../inbound.types.ts";
import type { createLedger, readLedgerLines } from "../ledger/ledger.ts";
import type { createFakeProvider } from "../providers/fake-provider.ts";
import type { harness } from "./converse-fixture.test.support.ts";
import type { Roster } from "./converse-fixture/chairman-and-seats.test.support.types.ts";

/** How a message is written to the chairman's phone: it returns the ref the phone gave the message. */
export type Send = (message: { text: string; replyTo?: string; }) => Promise<{ messageRef: string; }>;

/** The settings of one run of the harness, each optional. */
export type RunOptions = { queue?: QueuePort; roster?: Roster; send?: Send; live?: readonly string[]; until?: AbortSignal; };

/** One run of the harness: what `harness` returns. */
export type Rig = ReturnType<typeof harness>;

/** The converse module as the tests hold it: created by `createConverse`. */
export type Converse = ReturnType<typeof createConverse>;

/** The accepted update the inbound core hands to the converse module. */
export type Accepted = Extract<Handled, { action: "forward" }>["accepted"];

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
