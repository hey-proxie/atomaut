import type { Accepted, Handled } from "../../../src/messaging/inbound.types.ts";
import type { LinePrinter } from "../index.types.ts";
import type { ChairmanIds } from "../pair.types.ts";
import type { PollingProvider } from "../poll.types.ts";

/** The chairman's ids, as the listener's handlers read them. */
export type Chairman = ChairmanIds;

/** The handlers each update of a batch goes through: the core's inbound handler, the button answerer and the performer. */
export type HandlerParts = {
  inbound: { handle: (update: unknown) => Handled; }; answer: (update: unknown) => Promise<void>;
  perform: (action: Handled) => Promise<void>;
};

/** A forwarding hook: called with each message the core accepted for the chairman. */
export type ForwardHook = (accepted: Accepted) => Promise<void> | void;

/** Does one step of a performed action: its result is not used, and a step that fails is logged. */
export type Step = () => Promise<unknown> | unknown;

/** The options of the performer: the provider, the chairman, the forwarding hook and the log. */
export type PerformerOptions = {
  provider: PollingProvider; chairman: Chairman; onForward: ForwardHook; log: LinePrinter;
};

/** Performs what the core said to do with one update. */
export type Performer = (action: Handled) => Promise<void>;

/** The options of a reply: the provider, the log and the action that asks for it. */
export type ReplyOptions = { provider: PollingProvider; log: LinePrinter; action: Extract<Handled, { action: "reply" }>; };

/** The options of the answerer: the provider, the chairman and the log. */
export type AnswererOptions = { provider: PollingProvider; chairman: Chairman; log: LinePrinter; };

/** Answers the button press of one update, if it carries one. */
export type Answerer = (update: unknown) => Promise<void>;
