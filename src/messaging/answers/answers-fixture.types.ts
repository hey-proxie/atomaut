import type { createAnswers } from "../answers.ts";
import type { Answered, Orders } from "../answers.types.ts";
import type { createInbound } from "../inbound.ts";
import type { Handled } from "../inbound.types.ts";
import type { createLedger } from "../ledger/ledger.ts";
import type { fixtureGithub } from "./answers-fixture.test.support.ts";

/** A reply the answers path gave to a press. */
export type Reply = Extract<Answered, { action: "reply" }>;

/** One comment on a fixture row. */
export type FixtureComment = { body: string; createdAt: string; authorAssociation?: string; };

/** A GitHub row as the fixture holds it: its state, labels and comments. */
export type FixtureRow = { state: string; labels: string[]; comments: FixtureComment[]; };

/** The update the inbound accepted, as the answers path is handed it. */
export type AcceptedUpdate = Extract<Handled, { action: "forward" }>["accepted"];

/** What an orders port answers for one order. */
export type OrdersOutcome = Awaited<ReturnType<Orders["liaison"]>>;

/** The ledger the fixture writes to. */
export type FixtureLedger = ReturnType<typeof createLedger>;

/** Opens a new ledger over the same file. */
export type LedgerOpener = () => FixtureLedger;

/** The world a session runs over: the GitHub fixture, the clock and the orders port. */
export type FixtureWorld = { github: ReturnType<typeof fixtureGithub>; now: () => number; orders: Orders | undefined; };

/** The inbound and the answers path of one run of the fixture. */
export type FixtureSession = { inbound: ReturnType<typeof createInbound>; answers: ReturnType<typeof createAnswers>; };

/** The options of a callback press: its data and the bot message it is under, and any other update fields. */
export type PressOptions = { data?: string; messageId?: number; [field: string]: unknown; };

/** The options of a reply: the bot message it replies to, and any other message fields. */
export type ReplyOptions = { replyTo?: number; [field: string]: unknown; };

/** The options of the harness: the row GitHub starts with and the orders port. */
export type HarnessOptions = { initial?: FixtureRow; orders?: Orders; };

/** One call the fixture GitHub received: the operation and its argument. */
export type GithubCall = { op: string; arg?: string; };

/** The state the fixture GitHub keeps: its calls, the steps that fail once, and its rows. */
export type GithubState = { calls: GithubCall[]; failOnce: Set<string>; rows: Map<string, FixtureRow>; };

/** One order the orders port was given. */
export type FixtureOrder = { text: string; messageRef: string; };

/** The `createAnswers` a JavaScript caller reaches, unchecked by the compiler. */
export type JsAnswersFactory = { create(setup: unknown): unknown; };
