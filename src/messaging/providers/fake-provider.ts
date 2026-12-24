import { AUDIENCE, AUDIENCES, type InboundEvent, type Intent, type ListenOptions, type MessagingCapabilities } from "./provider-contract.ts";
import { writtenFormProblems } from "../answers/spoken.ts";

const DEFAULT_MAX_TEXT = 4096;

/** `destinations: 1` is the fake's default: one chat for both audiences, as a deployment with no announcements channel has. */
export const FULL_CAPABILITIES = Object.freeze({ silent: true, buttons: true, replies: true, conversation: true, maxText: DEFAULT_MAX_TEXT, destinations: 1, edit: true, pin: true });

type Record_ = Record<string, any>;
type Declared = MessagingCapabilities & { maxText: number; destinations: number };
type Outgoing = { text: string; silent?: boolean; actions?: unknown[]; replyTo?: string; audience?: string };
type Books = {
  intents: Intent[]; events: InboundEvent[]; sent: Record_[]; inbox: Record_[]; failures: unknown[];
  edits: { messageRef: string; from: string; to: string }[]; pinned: string[]; deleted: Record_[];
};
type Wiring = { declared: Declared; speech: ReturnType<typeof createSpeech>; sendMs: number; books: Books };
type Profile<D extends Declared> = { id: string; declared: D; identity: FakeOptions["identity"]; interruptible: boolean; speech: ReturnType<typeof createSpeech> };

/**
 * What the contract's 1.2 adds is opt-in, so `createFakeProvider()` is the fake every core test already sends through: `capabilities.spoken` makes `send`
 * refuse a written text, `interruptible` adds `interrupt`, and `identity` is declared when given. `sendMs` is how long a send of `maxText` characters
 * takes; a shorter one takes its share of that, as speech does.
 */
export type FakeOptions = { id?: string; capabilities?: MessagingCapabilities; interruptible?: boolean; sendMs?: number; identity?: Readonly<{ from: string }> };

/**
 * The fake records what it was given in `sent`, so a test asserts what the chairman would have received rather than what the core believes it did.
 * It can fail on demand (`failNext`) because the core's handling of a provider that throws, with a token in the message, is the behaviour most worth testing and the one a real provider makes hard to provoke.
 * @param options the fake's settings, all optional
 * @param options.id the provider's id
 * @param options.capabilities overrides for the full set of declared capabilities
 * @param options.interruptible whether it can be interrupted
 * @param options.sendMs how long a send of `maxText` characters takes
 * @param options.identity the identity it declares, when given
 */
export function createFakeProvider({ id = "fake", capabilities = {}, interruptible = false, sendMs = 0, identity }: FakeOptions = {}) {
  const declared = { ...FULL_CAPABILITIES, ...capabilities };
  const speech = createSpeech(sendMs / declared.maxText);
  const books = emptyBooks();
  return {
    ...profileOf({ id, declared, identity, interruptible, speech }),
    ...controlsOf(books),
    ...channelOf({ declared, speech, sendMs, books }),
  };
}

function emptyBooks(): Books {
  return { intents: [], events: [], sent: [], inbox: [], failures: [], edits: [], pinned: [], deleted: [] };
}

function profileOf<D extends Declared>({ id, declared, identity, interruptible, speech }: Profile<D>) {
  return {
    id,
    capabilities: declared,
    ...(identity === undefined ? {} : { identity }),
    interrupts: 0,
    ...(interruptible ? { async interrupt(this: { interrupts: number }) { this.interrupts += 1; speech.cutAll(); } } : {}),
  };
}

function controlsOf({ intents, events, sent, edits, pinned, deleted, failures, inbox }: Books) {
  return {
    receiveIntent(kind: Intent["kind"]) { intents.push({ kind }); },
    receiveEvent(event: InboundEvent) { events.push(event); },
    sent,
    edits,
    pinned,
    deleted,
    failNext(error: unknown) { failures.push(error); },
    receive(update: Record_) { inbox.push(update); },
  };
}

function channelOf(wiring: Wiring) {
  const { inbox, deleted, intents, events } = wiring.books;
  return {
    send(message: Outgoing) { return sendOver(wiring, message); },
    edit(change: { messageRef: string; text: string; audience?: string }) { return editOver(wiring, change); },
    pin(target: { messageRef: string; audience?: string }) { return pinOver(wiring.books, target); },
    poll(cursor: number | undefined, signal?: AbortSignal) { return pollOver(inbox, { cursor, signal }); },
    listen(options: ListenOptions): Promise<void> {
      return listenOver({ provider: this, deleted, intents, events }, options);
    },
  };
}

async function sendOver({ declared, speech, sendMs, books: { failures, sent } }: Wiring, message: Outgoing) {
  refuseSend(message, { failures, declared });
  const audience = message.audience ?? AUDIENCE.ask;
  const silent = declared.silent && message.silent === true;
  const messageRef = `fake-${sent.length + 1}`;
  const destination = declared.destinations >= AUDIENCES.length ? audience : AUDIENCE.ask;
  sent.push({ messageRef, text: message.text, silent, actions: message.actions, replyTo: message.replyTo, audience, destination });
  const interrupted = sendMs > 0 && await speech.say(message.text.length);
  return { messageRef, silent, audience, ...(interrupted ? { interrupted } : {}) };
}

function refuseSend(message: Outgoing, { failures, declared }: { failures: unknown[]; declared: Declared }): void {
  throwQueuedFailure(failures);
  if (typeof message?.text !== "string" || message.text === "") throw new RangeError("fake provider: text is empty");
  channelRulesOk(message, declared);
  spokenLimitsOk(message, declared);
}

function throwQueuedFailure(failures: unknown[]): void {
  if (failures.length > 0) throw failures.shift();
}

async function editOver({ declared, books }: Wiring, { messageRef, text }: { messageRef: string; text: string }) {
  throwQueuedFailure(books.failures);
  const record = sentRecord(books.sent, messageRef);
  if (typeof text !== "string" || text === "") throw new RangeError("fake provider: text is empty");
  if (text.length > declared.maxText) throw new RangeError(`fake provider: ${text.length} characters exceeds maxText ${declared.maxText}`);
  if (record.text === text) return { messageRef, unchanged: true };
  books.edits.push({ messageRef, from: record.text, to: text });
  record.text = text;
  return { messageRef, unchanged: false };
}

async function pinOver({ failures, sent, pinned }: Books, { messageRef }: { messageRef: string }) {
  throwQueuedFailure(failures);
  sentRecord(sent, messageRef);
  if (!pinned.includes(messageRef)) pinned.push(messageRef);
  return { messageRef };
}

function sentRecord(sent: Record_[], messageRef: string): Record_ {
  const record = sent.find((entry) => entry.messageRef === messageRef);
  if (record === undefined) throw new RangeError(`fake provider: no message ${JSON.stringify(messageRef)} was sent`);
  return record;
}

async function pollOver(inbox: Record_[], { cursor, signal }: { cursor: number | undefined; signal: AbortSignal | undefined }) {
  const after = typeof cursor === "number" ? cursor : 0;
  const updates = signal?.aborted ? [] : inbox.filter((update) => idOf(update) > after);
  return { updates, cursor: updates.reduce((highest, update) => Math.max(highest, idOf(update)), after) };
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
 * @param inbox the queued intents and events, and the provider the updates come from
 * @param options the listener's settings, as the core gives them
 * @param options.inbound the core's inbound handler
 * @param options.offsets where the listener reads and writes its cursor
 * @param options.onForward what to do with each accepted message
 * @param options.onIntent what to do with each intent
 * @param options.signal aborts the listener when it fires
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

/**
 * An update's id: `updateId` as a test writes it, or `update_id` as the wire's updates carry it, which is what the core's inbound reads.
 * @param update the update, as a test or the wire writes it
 */
const idOf = (update: Record_): number => update.updateId ?? update.update_id;
