// @ts-check

import { TimeLimitError, withinTime } from "../../install/time-limit.ts";
import { spokenForm } from "../answers/spoken.ts";

/**
 * What a provider declares it can do. `silent`, `buttons`, `replies` and `conversation` are the four every provider states; the rest are optional, and an
 * absent `edit` or `pin` is false. `maxText` is the longest text `send` takes whole. `spoken` (1.2) is a provider that says its text aloud, and `duplex`
 * (1.2) whether it listens while it speaks (`full`) or not (`half`): core only reads the first.
 * `destinations` of 1 means one chat for both audiences, so an announcement lands in the chairman's chat as it always did. A provider written before `edit` and `pin` is still a provider, since an absent one is false.
 */
export type MessagingCapabilities = { silent?: boolean; buttons?: boolean; replies?: boolean; conversation?: boolean; maxText?: number; ratePerSecond?: number; destinations?: number; edit?: boolean; pin?: boolean; spoken?: boolean; duplex?: "half" | "full"; acknowledges?: boolean; restartsWhenQuiet?: boolean; };

/** The intents a provider can tell core (1.2): stop the output now, wake, and go to sleep. */
export const INTENT_KINDS = Object.freeze(["stop", "wake", "sleep"] as const);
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
  inbound: { handle: (update: unknown) => any; accept?: (event: InboundEvent) => any };
  offsets: { read: () => number | undefined; write: (offset: number) => void };
  chairman: { userId: number; chatId: number };
  onForward?: (accepted: Readonly<Record<string, any>>) => Promise<void> | void;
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
  send(message: { text: string; silent?: boolean; actions?: unknown[]; replyTo?: string; audience?: string }): Promise<{ messageRef: string; silent: boolean; audience: string; interrupted?: boolean }>;
  poll?(cursor: number | undefined, signal?: AbortSignal): Promise<{ updates: Record<string, any>[]; cursor: number | undefined }>;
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

const CONTRACT_TEXT = "conformance probe";
const POLL_DEADLINE_MS = 1000;
export const INTERRUPT_DEADLINE_MS = 1000;
/** A spoken send takes as long as saying it does, so the one after an interrupt is given longer: it only has to prove the provider is not wedged. */
const AFTER_INTERRUPT_DEADLINE_MS = 5000;
const DUPLEX_MODES: readonly unknown[] = Object.freeze(["half", "full"]);
/** One text for each thing a spoken provider refuses. */
const WRITTEN_PROBES = Object.freeze(["see https://example.com", "ok\n\nas of 14:05Z"]);
const BOOLEAN_CAPABILITIES = Object.freeze(["silent", "buttons", "replies", "conversation"]);
/** Declared only by a provider that can do them: absent is false, so these are checked WHEN present and asked for only when `true`. */
const OPTIONAL_BOOLEAN_CAPABILITIES = Object.freeze(["edit", "pin", "spoken"]);

/**
 * Who a message is for. `ask` needs the chairman; `announcement` is told to him and asks nothing. The only two there are.
 * A provider refuses `actions` on an announcement always, because nothing there may require a reply. An absent `audience` means `ask`, where every send went before the field existed, and it is the core that refuses a kind with no declared audience.
 */
export const AUDIENCE = Object.freeze({ ask: "ask", announcement: "announcement" });
/** Typed as strings on purpose: it is what an UNTRUSTED `audience` is checked against, so `includes` must accept one. */
export const AUDIENCES: readonly string[] = Object.freeze(Object.values(AUDIENCE));
/** How many distinct destinations a provider may route the audiences to: one per audience at most. */
const MAX_DESTINATIONS = AUDIENCES.length;

export class ConformanceError extends Error {
  failures: { check: string; message: string }[];
  passed: string[];
  skipped: { check: string; reason: string }[];
  /**
   * @param failures each failed check and its message
   * @param passed the names of the checks that passed
   * @param skipped the checks that did not apply, each with its reason
   */
  constructor(failures: { check: string; message: string; }[], passed: string[], skipped: { check: string; reason: string; }[]) {
    super(`provider failed conformance: ${failures.map((failure) => `${failure.check} (${failure.message})`).join("; ")}`);
    this.name = "ConformanceError";
    this.failures = failures;
    this.passed = passed;
    this.skipped = skipped;
  }
}

/** Both directions for each probe of `provider`: the written text is refused, and what core would send in its place is taken. */
async function checkSpokenForm(provider: any) {
  await sendOk(provider, { text: CONTRACT_TEXT });
  for (const written of WRITTEN_PROBES) {
    expect({ condition: await rejects(() => provider.send({ text: written })) }, `a spoken provider accepted ${JSON.stringify(written)}, which cannot be spoken`);
    await sendOk(provider, { text: spokenForm(written) });
  }
}

/** A send of `maxText` characters is the longest one `provider` can be in the middle of, so that is the one interrupted. */
async function checkInterrupt(provider: any) {
  expect({ condition: typeof provider.interrupt === "function" }, "interrupt is declared and is not a function");
  const cut = settlement(() => provider.send({ text: "x".repeat(provider.capabilities.maxText) }), INTERRUPT_DEADLINE_MS);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const stopped = await settlement(() => provider.interrupt(), INTERRUPT_DEADLINE_MS);
  expect({ condition: stopped === "resolved" }, `interrupt() with a send in flight ${stopped}, and must resolve within ${INTERRUPT_DEADLINE_MS} ms`);
  expect({ condition: await cut !== "timed-out" }, `a send of maxText characters had not settled ${INTERRUPT_DEADLINE_MS} ms after it was interrupted`);
  const again = await settlement(() => provider.interrupt(), INTERRUPT_DEADLINE_MS);
  expect({ condition: again === "resolved" }, `a second interrupt() with nothing in flight ${again}`);
  const next = await settlement(() => sendOk(provider, { text: CONTRACT_TEXT }), AFTER_INTERRUPT_DEADLINE_MS);
  expect({ condition: next === "resolved" }, `a send after an interrupt ${next}`);
}

type Settlement = "resolved" | "rejected" | "timed-out";

/** How `action` ends, waiting no longer than `deadlineMs`. It is started at once. */
function settlement(action: () => Promise<unknown>, deadlineMs: number): Promise<Settlement> {
  const ended = withinTime(deadlineMs, "a provider call", (async () => action())());
  return ended.then((): Settlement => "resolved", (error: unknown): Settlement => (error instanceof TimeLimitError ? "timed-out" : "rejected"));
}

/**
 * Whether `action` rejects.
 * @param action the call that may reject
 */
async function rejects(action: () => Promise<unknown>): Promise<boolean> {
  try {
    await action();
    return false;
  } catch {
    return true;
  }
}

/**
 * Sends `message` through `provider` and checks that what came back has a messageRef.
 * @param provider the provider to send through
 * @param message the message to send
 */
async function sendOk(provider: any, message: Record<string, unknown>): Promise<any> {
  const result = await provider.send(message);
  expect({ condition: result !== null && typeof result === "object" }, "send returned no result object");
  expect({ condition: typeof result.messageRef === "string" && result.messageRef !== "" }, "send returned no messageRef");
  return result;
}

/**
 * @param check the check's outcome
 * @param check.condition whether the check holds
 * @param message what is said when it does not hold
 */
function expect({ condition }: { condition: boolean; }, message: string) {
  if (!condition) throw new Error(message);
}

const ALWAYS: Record<string, (provider: any) => Promise<void> | void> = {
  identity(provider) {
    expect({ condition: typeof provider.id === "string" && provider.id !== "" }, "id must be a non-empty string");
  },
  "capabilities-shape"(provider) {
    const caps = provider.capabilities;
    expect({ condition: caps !== null && typeof caps === "object" }, "capabilities must be an object");
    expectBooleanFlags(caps);
    expect({ condition: Number.isInteger(caps.maxText) && caps.maxText > 0 }, "capabilities.maxText must be a positive integer");
    expect({ condition: caps.ratePerSecond === undefined || (Number.isFinite(caps.ratePerSecond) && caps.ratePerSecond > 0) },
      "capabilities.ratePerSecond, when declared, must be a positive number");
    expect({ condition: caps.destinations === undefined || (Number.isInteger(caps.destinations) && caps.destinations >= 1 && caps.destinations <= MAX_DESTINATIONS) },
      `capabilities.destinations, when declared, must be an integer from 1 to ${MAX_DESTINATIONS}`);
    expect({ condition: caps.duplex === undefined || DUPLEX_MODES.includes(caps.duplex) }, 'capabilities.duplex, when declared, must be "half" or "full"');
  },
  async "send-returns-message-ref"(provider) {
    await sendOk(provider, { text: CONTRACT_TEXT });
  },
  async "message-refs-are-distinct"(provider) {
    const first = await sendOk(provider, { text: `${CONTRACT_TEXT} 1` });
    const second = await sendOk(provider, { text: `${CONTRACT_TEXT} 2` });
    expect({ condition: first.messageRef !== second.messageRef }, "two sends returned the same messageRef");
  },
  async "silent-is-honoured"(provider) {
    const requested = await sendOk(provider, { text: CONTRACT_TEXT, silent: true });
    expect({ condition: requested.silent === provider.capabilities.silent },
      `silent was requested and the provider reports applying silent=${requested.silent} while declaring capabilities.silent=${provider.capabilities.silent}`);
    const ordinary = await sendOk(provider, { text: CONTRACT_TEXT, silent: false });
    expect({ condition: ordinary.silent === false }, "an ordinary send was reported as silent");
  },
  async "audience-is-honoured"(provider) {
    for (const audience of AUDIENCES) {
      const result = await sendOk(provider, { text: CONTRACT_TEXT, audience });
      expect({ condition: result.audience === audience }, `audience ${audience} was requested and the provider reports applying audience=${JSON.stringify(result.audience)}`);
    }
    const unspecified = await sendOk(provider, { text: CONTRACT_TEXT });
    expect({ condition: unspecified.audience === AUDIENCE.ask }, `a send with no audience must land where every send did (ask), not ${JSON.stringify(unspecified.audience)}`);
  },
  async "unknown-audience-is-refused"(provider) {
    expect({ condition: await rejects(() => provider.send({ text: CONTRACT_TEXT, audience: "everyone" })) }, "an audience that is neither ask nor announcement was accepted");
  },
  async "max-text-is-accepted-at-the-limit"(provider) {
    await sendOk(provider, { text: "x".repeat(provider.capabilities.maxText) });
  },
  async "max-text-is-enforced"(provider) {
    const overlong = "x".repeat(provider.capabilities.maxText + 1);
    expect({ condition: await rejects(() => provider.send({ text: overlong })) }, `a text of maxText+1 (${overlong.length}) characters was accepted`);
  },
  async "empty-text-is-refused"(provider) {
    expect({ condition: await rejects(() => provider.send({ text: "" })) }, "an empty text was accepted");
  },
};

function expectBooleanFlags(caps: Record<string, unknown>) {
  for (const name of BOOLEAN_CAPABILITIES) expect({ condition: typeof caps[name] === "boolean" }, `capabilities.${name} must be a boolean`);
  for (const name of OPTIONAL_BOOLEAN_CAPABILITIES) {
    expect({ condition: caps[name] === undefined || typeof caps[name] === "boolean" }, `capabilities.${name}, when declared, must be a boolean`);
  }
}

const CONDITIONAL: Record<string, { applies: (provider: any) => boolean; reason: string; run: (provider: any) => Promise<void>; }> = {
  "reply-to-is-accepted": {
    applies: (provider) => provider.capabilities.replies === true,
    reason: "capabilities.replies is not declared",
    async run(provider) {
      const original = await sendOk(provider, { text: CONTRACT_TEXT });
      await sendOk(provider, { text: `${CONTRACT_TEXT} reply`, replyTo: original.messageRef });
    },
  },
  "actions-are-accepted": {
    applies: (provider) => provider.capabilities.buttons === true,
    reason: "capabilities.buttons is not declared",
    async run(provider) {
      await sendOk(provider, { text: CONTRACT_TEXT, actions: [{ label: "Yes", data: "yes" }] });
    },
  },
  "announcement-refuses-actions": {
    applies: (provider) => provider.capabilities.buttons === true,
    reason: "capabilities.buttons is not declared, so no provider-drawn action can be asked of an announcement",
    async run(provider) {
      await sendOk(provider, { text: CONTRACT_TEXT, audience: AUDIENCE.announcement });
      const refused = await rejects(() => provider.send({ text: CONTRACT_TEXT, audience: AUDIENCE.announcement, actions: [{ label: "Yes", data: "yes" }] }));
      expect({ condition: refused }, "an announcement carrying actions was accepted: the channel is one-way, so a button under it asks for an answer nobody reads");
    },
  },
  "announcement-reply-to-follows-its-destination": {
    applies: (provider) => provider.capabilities.replies === true,
    reason: "capabilities.replies is not declared, so a reply cannot be asked of an announcement",
    async run(provider) {
      const original = await sendOk(provider, { text: CONTRACT_TEXT });
      const reply = { text: CONTRACT_TEXT, audience: AUDIENCE.announcement, replyTo: original.messageRef };
      if ((provider.capabilities.destinations ?? 1) >= MAX_DESTINATIONS) {
        expect({ condition: await rejects(() => provider.send(reply)) }, "an announcement carrying replyTo into its own channel was accepted: the channel is one-way");
      } else {
        await sendOk(provider, reply);
      }
    },
  },
  "edit-changes-a-sent-message": {
    applies: (provider) => provider.capabilities.edit === true,
    reason: "capabilities.edit is not declared",
    async run(provider) {
      expect({ condition: typeof provider.edit === "function" }, "capabilities.edit is declared and edit is not a function");
      const original = await sendOk(provider, { text: CONTRACT_TEXT });
      const changed = await provider.edit({ messageRef: original.messageRef, text: `${CONTRACT_TEXT} edited` });
      expect({ condition: changed?.messageRef === original.messageRef }, `edit reported messageRef ${JSON.stringify(changed?.messageRef)} for ${original.messageRef}`);
      expect({ condition: changed.unchanged === false }, `an edit that changed the text reported unchanged=${JSON.stringify(changed.unchanged)}`);
    },
  },
  "edit-refuses-empty-and-overlong-text": {
    applies: (provider) => provider.capabilities.edit === true,
    reason: "capabilities.edit is not declared",
    async run(provider) {
      const original = await sendOk(provider, { text: CONTRACT_TEXT });
      expect({ condition: await rejects(() => provider.edit({ messageRef: original.messageRef, text: "" })) }, "an edit to empty text was accepted");
      const overlong = "x".repeat(provider.capabilities.maxText + 1);
      expect({ condition: await rejects(() => provider.edit({ messageRef: original.messageRef, text: overlong })) }, `an edit to a text of maxText+1 (${overlong.length}) characters was accepted`);
    },
  },
  "pin-is-accepted": {
    applies: (provider) => provider.capabilities.pin === true,
    reason: "capabilities.pin is not declared",
    async run(provider) {
      expect({ condition: typeof provider.pin === "function" }, "capabilities.pin is declared and pin is not a function");
      const original = await sendOk(provider, { text: CONTRACT_TEXT });
      const pinned = await provider.pin({ messageRef: original.messageRef });
      expect({ condition: pinned?.messageRef === original.messageRef }, `pin reported messageRef ${JSON.stringify(pinned?.messageRef)} for ${original.messageRef}`);
    },
  },
  "poll-returns-updates-and-honours-abort": {
    applies: (provider) => provider.capabilities.conversation === true,
    reason: "capabilities.conversation is not declared",
    run: checkPoll,
  },
  "spoken-form-is-enforced": {
    applies: (provider) => provider.capabilities.spoken === true,
    reason: "capabilities.spoken is not declared",
    run: checkSpokenForm,
  },
  "interrupt-stops-a-send": {
    applies: (provider) => provider.interrupt !== undefined,
    reason: "interrupt is not declared",
    run: checkInterrupt,
  },
  "duplex-declares-interrupt": {
    applies: (provider) => provider.capabilities.duplex !== undefined,
    reason: "capabilities.duplex is not declared",
    run: async (provider) => expect({ condition: typeof provider.interrupt === "function" }, "capabilities.duplex is declared and interrupt is not a function: a provider that talks must be stoppable"),
  },
  "identity-shape": {
    applies: (provider) => provider.identity !== undefined,
    reason: "identity is not declared",
    run: async (provider) => expect({ condition: typeof provider.identity?.from === "string" && provider.identity.from !== "" }, "identity.from must be a non-empty string"),
  },
};

/**
 * One call with a signal that is already aborted, since a real long poll would block this check for its whole timeout. Returning promptly once told to stop is the property the listener's shutdown depends on.
 * @param provider the provider whose poll is checked
 */
async function checkPoll(provider: any) {
  expect({ condition: typeof provider.poll === "function" }, "capabilities.conversation is declared and poll is not a function");
  const aborted = new AbortController();
  aborted.abort();
  let timer;
  const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve({ timedOut: true }), POLL_DEADLINE_MS); });
  const settled = provider.poll(undefined, aborted.signal).then((value: { updates?: unknown; }) => ({ value }), () => ({ rejected: true }));
  const outcome = await Promise.race([settled, deadline]);
  clearTimeout(timer);
  expect({ condition: !outcome.timedOut }, `poll with an already-aborted signal did not settle within ${POLL_DEADLINE_MS} ms`);
  if ("value" in outcome) expect({ condition: Array.isArray(outcome.value?.updates) }, "poll must resolve { updates: [...], cursor }");
}

/**
 * Runs every check, so one run reports EVERY way a provider is wrong rather than the first. Every provider's own test calls it, so a provider that fails it cannot be wired in. A check that does not apply is listed in `skipped` with its reason, never passed.
 * @param provider the provider under test
 *
 * @returns resolves only when nothing failed
 * @throws {ConformanceError} listing each failed check
 */
export async function runProviderConformance(provider: any): Promise<{ passed: string[]; skipped: { check: string; reason: string; }[]; }> {
  const failures: { check: string; message: string; }[] = [];
  const passed: string[] = [];
  const skipped: { check: string; reason: string; }[] = [];
  const shapeOk = await attempt("provider-object", () => expect({ condition: provider !== null && typeof provider === "object" && typeof provider.send === "function" }, "a provider is an object with a send function"), failures);
  if (!shapeOk) throw new ConformanceError(failures, passed, skipped);
  await runUnconditionalChecks(provider, { failures, passed });
  await runConditionalChecks(provider, { failures, passed, skipped });
  if (failures.length > 0) throw new ConformanceError(failures, passed, skipped);
  return { passed, skipped };
}

async function runUnconditionalChecks(provider: unknown, { failures, passed }: { failures: { check: string; message: string; }[]; passed: string[]; }) {
  for (const [check, run] of Object.entries(ALWAYS)) {
    if (await attempt(check, () => run(provider), failures)) passed.push(check);
  }
}

async function runConditionalChecks(provider: unknown, { failures, passed, skipped }: { failures: { check: string; message: string; }[]; passed: string[]; skipped: { check: string; reason: string; }[]; }) {
  for (const [check, { applies, reason, run }] of Object.entries(CONDITIONAL)) {
    if (!(await attempt(`${check}:applicability`, () => applies(provider), failures))) continue;
    if (!applies(provider)) skipped.push({ check, reason });
    else if (await attempt(check, () => run(provider), failures)) passed.push(check);
  }
}

/**
 * Runs one check and records its failure; true when it passed.
 * @param check the check's name
 * @param run the check, which throws when it fails
 * @param failures the list a failure is pushed onto
 */
async function attempt(check: string, run: () => unknown, failures: { check: string; message: string; }[]): Promise<boolean> {
  try {
    await run();
    return true;
  } catch (error) {
    failures.push({ check, message: error instanceof Error ? error.message : String(error) });
    return false;
  }
}
