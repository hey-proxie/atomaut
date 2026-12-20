// THE IN-MEMORY PROVIDER: the reference that passes `runProviderConformance`, and what every core test sends through. It records what
// it was given in `sent`, so a test asserts what the CHAIRMAN would have received rather than what the core believes it did.
//
// It can fail on demand (`failNext`) because the core's handling of a provider that throws, with a token in the message, is the
// behaviour most worth testing and the one a real provider makes hard to provoke.
//
// TypeScript since a11ign/a11ign#3556: only tests import it, and node strips the types itself (docs/guide/development.md, "Source is TypeScript").

import { AUDIENCE, AUDIENCES, type InboundEvent, type Intent, type ListenOptions, type MessagingCapabilities } from "./provider-contract.ts";
import { writtenFormProblems } from "./spoken.ts";

const DEFAULT_MAX_TEXT = 4096;

// `destinations: 1` is the fake's default: one chat for both audiences, as a deployment with no announcements channel has. A test that
// routes asks and announcements to different places declares `destinations: 2` and reads `destination` off what was `sent`.
// It edits and pins (a11ign/a11ign#4744), so the asks row can be tested against it: an edit rewrites the `text` of the record in `sent`, and
// is kept in `edits`; `pinned` is the refs pinned, in order, as a chat's pinned list is (a pin adds to it, and pinning twice is one pin).
export const FULL_CAPABILITIES = Object.freeze({ silent: true, buttons: true, replies: true, conversation: true, maxText: DEFAULT_MAX_TEXT, destinations: 1, edit: true, pin: true });

type Record_ = Record<string, any>;

/**
 * What the contract's 1.2 adds is opt-in, so `createFakeProvider()` is the fake every core test already sends through: `capabilities.spoken` makes `send`
 * refuse a written text, `interruptible` adds `interrupt`, and `identity` is declared when given. `sendMs` is how long a send of `maxText` characters
 * takes; a shorter one takes its share of that, as speech does.
 */
export type FakeOptions = { id?: string; capabilities?: MessagingCapabilities; interruptible?: boolean; sendMs?: number; identity?: Readonly<{ from: string }> };

export function createFakeProvider({ id = "fake", capabilities = {}, interruptible = false, sendMs = 0, identity }: FakeOptions = {}) {
  const declared = { ...FULL_CAPABILITIES, ...capabilities };
  const speech = createSpeech(sendMs / declared.maxText);
  const intents: Intent[] = [];
  const events: InboundEvent[] = [];
  const sent: Record_[] = [];
  const inbox: Record_[] = [];
  const failures: unknown[] = [];
  const edits: { messageRef: string; from: string; to: string }[] = [];
  const pinned: string[] = [];
  const deleted: Record_[] = [];

  /** The record of a message this provider sent; one it never sent is what Telegram's "message to edit not found" is. */
  function sentRecord(messageRef: string): Record_ {
    const record = sent.find((entry) => entry.messageRef === messageRef);
    if (record === undefined) throw new RangeError(`fake provider: no message ${JSON.stringify(messageRef)} was sent`);
    return record;
  }

  return {
    id,
    capabilities: declared,
    ...(identity === undefined ? {} : { identity }),
    interrupts: 0,
    ...(interruptible ? { async interrupt(this: { interrupts: number }) { this.interrupts += 1; speech.cutAll(); } } : {}),
    receiveIntent(kind: Intent["kind"]) {
      intents.push({ kind });
    },
    receiveEvent(event: InboundEvent) {
      events.push(event);
    },
    sent,
    edits,
    pinned,
    /** what the inbound loop was told to delete from the chat (a message that held a credential), in order */
    deleted,
    /** the next `send` rejects with `error`, once */
    failNext(error: unknown) {
      failures.push(error);
    },
    /** an inbound update, with an increasing `updateId` */
    receive(update: Record_) {
      inbox.push(update);
    },
    async send(message: { text: string; silent?: boolean; actions?: unknown[]; replyTo?: string; audience?: string }) {
      if (failures.length > 0) throw failures.shift();
      if (typeof message?.text !== "string" || message.text === "") throw new RangeError("fake provider: text is empty");
      channelRulesOk(message, declared);
      spokenLimitsOk(message, declared);
      const audience = message.audience ?? AUDIENCE.ask;
      const silent = declared.silent && message.silent === true;
      const messageRef = `fake-${sent.length + 1}`;
      // `destination` is where it WENT: the audience's own place with two destinations, the one chat with one.
      const destination = declared.destinations >= AUDIENCES.length ? audience : AUDIENCE.ask;
      sent.push({ messageRef, text: message.text, silent, actions: message.actions, replyTo: message.replyTo, audience, destination });
      const interrupted = sendMs > 0 && await speech.say(message.text.length);
      return { messageRef, silent, audience, ...(interrupted ? { interrupted } : {}) };
    },
    async edit({ messageRef, text }: { messageRef: string; text: string; audience?: string }) {
      if (failures.length > 0) throw failures.shift();
      const record = sentRecord(messageRef);
      if (typeof text !== "string" || text === "") throw new RangeError("fake provider: text is empty");
      if (text.length > declared.maxText) throw new RangeError(`fake provider: ${text.length} characters exceeds maxText ${declared.maxText}`);
      if (record.text === text) return { messageRef, unchanged: true };
      edits.push({ messageRef, from: record.text, to: text });
      record.text = text;
      return { messageRef, unchanged: false };
    },
    async pin({ messageRef }: { messageRef: string; audience?: string }) {
      if (failures.length > 0) throw failures.shift();
      sentRecord(messageRef);
      if (!pinned.includes(messageRef)) pinned.push(messageRef);
      return { messageRef };
    },
    async poll(cursor: number | undefined, signal?: AbortSignal) {
      const after = typeof cursor === "number" ? cursor : 0;
      const updates = signal?.aborted ? [] : inbox.filter((update) => idOf(update) > after);
      return { updates, cursor: updates.reduce((highest, update) => Math.max(highest, idOf(update)), after) };
    },
    /** The inbound loop (messaging contract 1.1), generic: see {@link listenOver}. */
    listen(options: ListenOptions): Promise<void> {
      return listenOver({ provider: this, deleted, intents, events }, options);
    },
  };
}

/**
 * The channel rules of a send: the audience is one the contract names, and an announcement is one-way as the real provider enforces it -- no actions
 * ever, and no replyTo once the channel is a destination of its own.
 *
 * @param message the message about to be sent
 * @param message.text what it says
 * @param message.silent whether the sender asked for silence
 * @param message.actions the buttons it carries
 * @param message.replyTo the ref it answers
 * @param message.audience the place it is bound for
 * @param declared the provider's declared capabilities
 */
function channelRulesOk(message: { text: string; silent?: boolean; actions?: unknown[]; replyTo?: string; audience?: string }, declared: MessagingCapabilities & { destinations: number }): void {
  const audience = message.audience ?? AUDIENCE.ask;
  if (!AUDIENCES.includes(audience)) throw new RangeError(`fake provider: audience ${JSON.stringify(audience)} is not one of ${AUDIENCES.join(", ")}`);
  const toChannel = audience === AUDIENCE.announcement && declared.destinations >= AUDIENCES.length;
  if (audience === AUDIENCE.announcement && (message.actions?.length ?? 0) > 0) throw new RangeError("fake provider: an announcement is one-way and carries no actions");
  if (toChannel && message.replyTo !== undefined) throw new RangeError("fake provider: an announcement in the channel is one-way and carries no replyTo");
}

/**
 * The limits a send is held to: its text within `maxText`, and a spoken provider saying only what can be spoken -- none of the written-form
 * problems `writtenFormProblems` finds.
 *
 * @param message the message about to be sent
 * @param message.text what it says
 * @param message.silent whether the sender asked for silence
 * @param message.actions the buttons it carries
 * @param message.replyTo the ref it answers
 * @param message.audience the place it is bound for
 * @param declared the provider's declared capabilities
 */
function spokenLimitsOk(message: { text: string; silent?: boolean; actions?: unknown[]; replyTo?: string; audience?: string }, declared: MessagingCapabilities & { maxText: number }): void {
  if (message.text.length > declared.maxText) {
    throw new RangeError(`fake provider: ${message.text.length} characters exceeds maxText ${declared.maxText}`);
  }
  const unspeakable = declared.spoken === true ? writtenFormProblems(message.text) : [];
  if (unspeakable.length > 0) throw new RangeError(`fake provider: a spoken provider cannot say ${unspeakable.join(" or ")}`);
}

/** The sends in flight: each lasts `msPerCharacter` times its length, and `cutAll` ends them at once. */
function createSpeech(msPerCharacter: number) {
  const inFlight = new Set<() => void>();
  return {
    say: (characters: number) => saying(inFlight, msPerCharacter * characters),
    cutAll() {
      for (const cut of inFlight) cut();
      inFlight.clear();
    },
  };
}

/** Resolves to false after `ms`, or to true as soon as the function it adds to `inFlight` is called. */
function saying(inFlight: Set<() => void>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const cut = () => { clearTimeout(timer); resolve(true); };
    const finish = () => { inFlight.delete(cut); resolve(false); };
    const timer = setTimeout(finish, ms);
    inFlight.add(cut);
  });
}

type Pollable = { poll: (cursor: number | undefined, signal?: AbortSignal) => Promise<{ updates: Record_[]; cursor: number | undefined }>; send: (message: { text: string }) => Promise<unknown> };
type Inbox = { provider: Pollable; deleted: Record_[]; intents: Intent[]; events: InboundEvent[] };
type Listener = Required<Pick<ListenOptions, "inbound" | "offsets" | "onForward" | "onIntent">> & Pick<ListenOptions, "signal"> & Inbox;
type Position = { cursor: number | undefined };

/**
 * Polls `provider`, hands each update to the core, and does what the core says (delete the message that held a credential, send the reply, forward what is accepted). It returns when the signal aborts
 * or when `poll` has nothing more: an in-memory inbox has no long poll to wait on, so a test that receives its updates first runs to the end.
 * The intents and events queued in `inbox` are handed over in each turn (to `onIntent`, and to `inbound.accept`), before its updates and before it says there is nothing more.
 */
async function listenOver(inbox: Inbox, { inbound, offsets, onForward = () => {}, onIntent = () => {}, signal }: ListenOptions): Promise<void> {
  const listener = { ...inbox, inbound, offsets, onForward, onIntent, signal };
  let position: Position | null = { cursor: offsets.read() };
  while (position !== null && signal?.aborted !== true) position = await takeNextBatch(listener, position);
}

/** Takes the batch after `cursor` and says where `listener` then is, or null when `poll` has nothing more. */
async function takeNextBatch(listener: Listener, { cursor }: Position): Promise<Position | null> {
  const batch = await listener.provider.poll(cursor, listener.signal);
  for (const intent of listener.intents.splice(0)) await listener.onIntent(intent);
  for (const event of listener.events.splice(0)) await actOn(listener, listener.inbound.accept!(event));
  if (batch.updates.length === 0) return null;
  for (const update of batch.updates) await actOn(listener, listener.inbound.handle(update));
  if (batch.cursor !== undefined && batch.cursor !== cursor) listener.offsets.write(batch.cursor);
  return { cursor: batch.cursor };
}

async function actOn({ provider, deleted, onForward }: Listener, action: any): Promise<void> {
  if (action.action === "reply") {
    if (action.deleteMessage !== null) deleted.push(action.deleteMessage);
    await provider.send({ text: action.text });
  }
  if (action.action === "forward") await onForward(action.accepted);
}

/** An update's id: `updateId` as a test writes it, or `update_id` as the wire's updates carry it, which is what the core's inbound reads. */
const idOf = (update: Record_): number => update.updateId ?? update.update_id;
