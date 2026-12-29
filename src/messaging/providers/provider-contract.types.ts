import type { Accepted, Handled } from "../inbound.types.ts";
import type { INTENT_KINDS } from "./provider-contract.ts";

/**
 * What a provider declares it can do. `silent`, `buttons`, `replies` and `conversation` are the four every provider states; the rest are optional, and an
 * absent `edit` or `pin` is false. `maxText` is the longest text `send` takes whole. `spoken` (1.2) is a provider that says its text aloud, and `duplex`
 * (1.2) whether it listens while it speaks (`full`) or not (`half`): core only reads the first.
 * `destinations` of 1 means one chat for both audiences, so an announcement lands in the chairman's chat as it always did. A provider written before `edit` and `pin` is still a provider, since an absent one is false.
 */
export type MessagingCapabilities = { silent?: boolean; buttons?: boolean; replies?: boolean; conversation?: boolean; maxText: number; ratePerSecond?: number; destinations?: number; edit?: boolean; pin?: boolean; spoken?: boolean; duplex?: "half" | "full"; acknowledges?: boolean; restartsWhenQuiet?: boolean; };

/** The intents a provider can tell core: a kind from `INTENT_KINDS`. */
export type Intent = Readonly<{ kind: (typeof INTENT_KINDS)[number] }>;

/**
 * An inbound event in no provider's shape (1.2): what a provider with an `identity` hands `inbound.accept`. `id` is a safe integer the provider never
 * uses twice, across restarts too (core deduplicates on it against the events in its whole ledger). `from` must equal `identity.from`. Its ref, which
 * `send` is handed as `replyTo`, is `event-<id>`.
 */
export type InboundEvent = Readonly<{ id: number; from: string } & ({ kind: "message"; text: string } | { kind: "button"; data: string })>;

/**
 * What a provider that listens is given to run its inbound loop (messaging contract 1.1, A11-162): the core's `inbound` (`handle` writes the ledger line and says what to do with an
 * update), the offset store the provider asks from and moves, the chairman's ids, what to do with an update the core forwards, the clock, a signal that ends the loop and a log. It
 * RETURNS when `signal` aborts and THROWS an error that carries `refusal: true` for a failure restarting cannot mend (two pollers on one bot), and whatever else cannot be retried past.
 *
 * 1.2: `inbound.accept` takes an `InboundEvent` (core always provides it), and `onIntent` takes a stop, wake or sleep. An intent goes THERE and never
 * through `onForward`, which leads to the liaison's queue. A provider calls it as soon as it hears it, without waiting for an `onForward` in flight.
 */
export type ListenOptions = Readonly<{
  inbound: { handle: (update: unknown) => Handled; accept?: (event: InboundEvent) => Handled };
  offsets: { read: () => number | undefined; write: (offset: number) => void };
  chairman: { userId: number; chatId: number };
  onForward?: (accepted: Accepted) => Promise<void> | void;
  onIntent?: (intent: Intent) => Promise<void> | void;
  sleep: (ms: number) => Promise<void>;
  signal?: AbortSignal;
  log?: (line: string) => void;
  /** Asked by a provider that declares `restartsWhenQuiet`, at each quiet moment: true ends its loop, so the listener restarts on a new release between conversations. */
  endWhenQuiet?: () => boolean;
}>;

/** The messaging contract's provider (A11-158): the shape `runProviderConformance` checks, written as a type. `poll`, `edit` and `pin` are opt-in, and so are the two of 1.1 (A11-162) and the two of 1.2 (HEY-68). */
export interface MessagingProvider {
  id: string;
  capabilities: MessagingCapabilities;
  /**
   * `send` returns the `silent` and `audience` it applied, so a provider that ignores a field cannot pass for one that honours it. It rejects text longer than `maxText`, and empty text, rather than cutting it.
   * @param message the text and the options it is sent with
   * @param message.text the text to send
   * @param message.silent whether the message is sent without a notification
   * @param message.actions the buttons drawn under the message
   * @param message.replyTo the ref of the message this one answers
   * @param message.audience the destination, `ask` or `announcement`
   */
  send(message: { text: string; silent?: boolean; actions?: unknown[]; replyTo?: string; audience?: string }): Promise<{ messageRef: string; silent?: boolean; audience?: string; interrupted?: boolean }>;
  poll?(cursor: number | undefined, signal?: AbortSignal): Promise<{ updates: unknown[]; cursor: number | undefined }>;
  /**
   * Writes new text over a sent message and reports `unchanged: true` when the text already was that. It takes the audience the message was sent to, since a message ref means something only inside its own chat.
   * The suite asks only for `unchanged: false`, because the first needs the provider's own wire answer ("message is not modified" for Telegram), which the provider's own test pins.
   * @param request the message to change and its new text
   * @param request.messageRef the ref of the sent message
   * @param request.text the new text
   * @param request.audience the destination the message was sent to
   */
  edit?(request: { messageRef: string; text: string; audience?: string }): Promise<{ messageRef: string; unchanged: boolean }>;
  /**
   * Keeps one message pinned, silently: bookkeeping must not ring.
   * @param request the message to pin
   * @param request.messageRef the ref of the sent message
   * @param request.audience the destination the message was sent to
   */
  pin?(request: { messageRef: string; audience?: string }): Promise<{ messageRef: string }>;
  /**
   * 1.1. Takes the buttons off a message the chairman answered, so they cannot be pressed twice. Present on a provider that draws buttons.
   * @param messageRef the message whose buttons come off
   */
  clearKeyboard?(messageRef: string): Promise<void>;
  /**
   * 1.1. Runs the inbound loop (see {@link ListenOptions}). Present on a provider created for conversation.
   * @param options what the loop is given, see ListenOptions
   */
  listen?(options: ListenOptions): Promise<void>;
  /**
   * 1.2. Stops output now, and resolves once it has stopped; with nothing in flight it resolves too. A `send` it cuts settles: prefer resolving it with
   * `interrupted: true`, since core takes a rejection as not delivered and may send that text again.
   */
  interrupt?(): Promise<void>;
  /** 1.2. Who the provider vouches is speaking: an `InboundEvent`'s `from` must equal it. */
  identity?: Readonly<{ from: string }>;
}

/** How a check ends: resolved, rejected, or cut off by its deadline. */
export type Settlement = "resolved" | "rejected" | "timed-out";

/** A check that did not hold, with what was said about it. */
export type ConformanceFailure = { check: string; message: string; };

/** A check that did not apply to the provider, with the reason it did not. */
export type ConformanceSkip = { check: string; reason: string; };

/** The outcome of a whole conformance run: the checks that passed, and those that did not apply. */
export type ConformanceReport = { passed: string[]; skipped: ConformanceSkip[]; };

/** The failures and passes gathered so far in a conformance run. */
export type ConformanceTally = { failures: ConformanceFailure[]; passed: string[]; };

/** The tally of a run, with the checks that did not apply. */
export type ConformanceTallyWithSkips = ConformanceTally & { skipped: ConformanceSkip[]; };

/** One condition a check asserts, with the name of what it asserts. */
export type ConformanceCondition = { condition: boolean; };

/** A check that runs only when its `applies` says so: the reason it is skipped, and what it runs. */
export type ConditionalCheck = { applies: (provider: MessagingProvider) => boolean; reason: string; run: (provider: MessagingProvider) => Promise<void>; };

/** A check that runs for every provider. */
export type ProviderCheck = (provider: MessagingProvider) => Promise<void> | void;

/** The reply from a poll, as a conformance check reads it. */
export type PollReply = { updates?: unknown; };

/** How a poll that was told to stop ended: with a reply, rejected, or not in time. */
export type PollOutcome = { value?: PollReply; rejected?: boolean; timedOut?: boolean; };

/** An action a check awaits, which may reject. */
export type CheckAction = () => Promise<unknown>;

/** A synchronous action a check attempts. */
export type CheckAttempt = () => unknown;

/** The members a broken test provider overrides on the working fake, each left unknown so a test can break it any way. */
export type BrokenMembers = { id?: string; send?: (message: { text: string; silent?: boolean; }) => Promise<unknown>; poll?: unknown; capabilities?: unknown; edit?: unknown; pin?: unknown; };

/** Replaces some of the working fake's members, given that fake, for a test's broken provider. */
export type BrokenOverride = (real: MessagingProvider) => BrokenMembers;
