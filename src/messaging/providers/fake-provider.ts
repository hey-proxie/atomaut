import { hasFeatures } from "../../plugins/has-features.ts";
import { writtenFormProblems } from "../answers/spoken.ts";
import type { Handled } from "../inbound.types.ts";
import type { ChannelDeclared, Cut, DeclaredCapabilities, EditChange, FakeBooks, FakeOptions, FakeProfile, FakeUpdate, FakeWiring, Inbox, InterruptTarget, LimitDeclared, Listener, OutgoingMessage, PinTarget, Pollable, PollRequest, Position, RefusalContext, SelfProvider, SentRecord, Speech } from "./fake-provider.types.ts";
import type { InboundEvent, Intent, ListenOptions } from "./provider-contract.types.ts";
import { AUDIENCE, AUDIENCES } from "./provider-contract/audience.ts";

const DEFAULT_MAX_TEXT = 4096;

/** `destinations: 1` is the fake's default: one chat for both audiences, as a deployment with no announcements channel has. */
export const FULL_CAPABILITIES = Object.freeze({ silent: true, buttons: true, replies: true, conversation: true, maxText: DEFAULT_MAX_TEXT, destinations: 1, edit: true, pin: true });

/**
 * What the contract's 1.2 adds is opt-in, so `createFakeProvider()` is the fake every core test already sends through: `capabilities.spoken` makes `send`
 * refuse a written text, `interruptible` adds `interrupt`, and `identity` is declared when given. `sendMs` is how long a send of `maxText` characters
 * takes; a shorter one takes its share of that, as speech does.
 */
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
  const provider = {
    ...profileOf({ id, declared, identity, interruptible, speech }),
    ...controlsOf(books),
    ...channelOf({ declared, speech, sendMs, books }, (): Pollable => provider),
  };
  return provider;
}

function emptyBooks(): FakeBooks {
  return { intents: [], events: [], sent: [], inbox: [], failures: [], edits: [], pinned: [], deleted: [] };
}

function profileOf<D extends DeclaredCapabilities>({ id, declared, identity, interruptible, speech }: FakeProfile<D>) {
  return {
    id,
    capabilities: declared,
    ...(identity !== undefined && { identity }),
    interrupts: 0,
    ...(interruptible && { async interrupt(this: InterruptTarget) { this.interrupts += 1; speech.cutAll(); } }),
  };
}

function controlsOf({ intents, events, sent, edits, pinned, deleted, failures, inbox }: FakeBooks) {
  return {
    receiveIntent(kind: Intent["kind"]) { intents.push({ kind }); },
    receiveEvent(event: InboundEvent) { events.push(event); },
    sent,
    edits,
    pinned,
    deleted,
    failNext(error: unknown) { failures.push(error); },
    receive(update: FakeUpdate) { inbox.push(update); },
  };
}

function channelOf(wiring: FakeWiring, self: SelfProvider) {
  const { inbox, deleted, intents, events } = wiring.books;
  return {
    send(message: OutgoingMessage) { return sendOver(wiring, message); },
    edit(change: EditChange) { return editOver(wiring, change); },
    pin(target: PinTarget) { return pinOver(wiring.books, target); },
    poll(cursor: number | undefined, signal?: AbortSignal) { return pollOver(inbox, { cursor, signal }); },
    listen(options: ListenOptions): Promise<void> {
      return listenOver({ provider: self(), deleted, intents, events }, options);
    },
  };
}

async function sendOver({ declared, speech, sendMs, books: { failures, sent } }: FakeWiring, message: OutgoingMessage) {
  refuseSend(message, { failures, declared });
  const audience = message.audience ?? AUDIENCE.ask;
  const silent = declared.silent && message.silent === true;
  const messageRef = `fake-${sent.length + 1}`;
  const destination = declared.destinations >= AUDIENCES.length ? audience : AUDIENCE.ask;
  sent.push({ messageRef, text: message.text, silent, actions: message.actions, replyTo: message.replyTo, audience, destination });
  const interrupted = sendMs > 0 && await speech.say(message.text.length);
  return { messageRef, silent, audience, ...(interrupted && { interrupted }) };
}

function refuseSend(message: OutgoingMessage, { failures, declared }: RefusalContext): void {
  throwQueuedFailure(failures);
  if (typeof message?.text !== "string" || message.text === "") throw new RangeError("fake provider: text is empty");
  channelRulesOk(message, declared);
  spokenLimitsOk(message, declared);
}

function throwQueuedFailure(failures: unknown[]): void {
  if (failures.length > 0) throw failures.shift();
}

async function editOver({ declared, books }: FakeWiring, { messageRef, text }: EditChange) {
  throwQueuedFailure(books.failures);
  if (typeof text !== "string" || text === "") throw new RangeError("fake provider: text is empty");
  if (text.length > declared.maxText) throw new RangeError(`fake provider: ${text.length} characters exceeds maxText ${declared.maxText}`);
  const record = sentRecord(books.sent, messageRef);
  if (record.text === text) return { messageRef, unchanged: true };
  books.edits.push({ messageRef, from: record.text, to: text });
  record.text = text;
  return { messageRef, unchanged: false };
}

async function pinOver({ failures, sent, pinned }: FakeBooks, { messageRef }: PinTarget) {
  throwQueuedFailure(failures);
  sentRecord(sent, messageRef);
  if (!pinned.includes(messageRef)) pinned.push(messageRef);
  return { messageRef };
}

function sentRecord(sent: SentRecord[], messageRef: string): SentRecord {
  const record = sent.find((entry) => entry.messageRef === messageRef);
  if (record === undefined) throw new RangeError(`fake provider: no message ${JSON.stringify(messageRef)} was sent`);
  return record;
}

async function pollOver(inbox: FakeUpdate[], { cursor, signal }: PollRequest) {
  const after = typeof cursor === "number" ? cursor : 0;
  const updates = signal?.aborted ? [] : inbox.filter((update) => idOf(update) > after);
  let highest = after;
  for (const update of updates) highest = Math.max(highest, idOf(update));
  return { updates, cursor: highest };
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
function channelRulesOk(message: OutgoingMessage, declared: ChannelDeclared): void {
  const audience = message.audience ?? AUDIENCE.ask;
  if (!AUDIENCES.includes(audience)) throw new RangeError(`fake provider: audience ${JSON.stringify(audience)} is not one of ${AUDIENCES.join(", ")}`);
  if (audience === AUDIENCE.announcement && (message.actions?.length ?? 0) > 0) throw new RangeError("fake provider: an announcement is one-way and carries no actions");
  const isToChannel = audience === AUDIENCE.announcement && declared.destinations >= AUDIENCES.length;
  if (isToChannel && message.replyTo !== undefined) throw new RangeError("fake provider: an announcement in the channel is one-way and carries no replyTo");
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
function spokenLimitsOk(message: OutgoingMessage, declared: LimitDeclared): void {
  if (message.text.length > declared.maxText) {
    throw new RangeError(`fake provider: ${message.text.length} characters exceeds maxText ${declared.maxText}`);
  }
  const unspeakable = declared.spoken === true ? writtenFormProblems(message.text) : [];
  if (unspeakable.length > 0) throw new RangeError(`fake provider: a spoken provider cannot say ${unspeakable.join(" or ")}`);
}

/** The sends in flight: each lasts `msPerCharacter` times its length, and `cutAll` ends them at once. */
function createSpeech(msPerCharacter: number): Speech {
  const inFlight = new Set<Cut>();
  return {
    say: (characters: number) => isInterrupted(inFlight, msPerCharacter * characters),
    cutAll() {
      for (const cut of inFlight) cut();
      inFlight.clear();
    },
  };
}

/** Resolves to false after `ms`, or to true as soon as the function it adds to `inFlight` is called. */
function isInterrupted(inFlight: Set<Cut>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const cut = () => { clearTimeout(timer); resolve(true); };
    const finish = () => { inFlight.delete(cut); resolve(false); };
    const timer = setTimeout(finish, ms);
    inFlight.add(cut);
  });
}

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
  for (const event of listener.events.splice(0)) await actOn(listener, acceptedBy(listener, event));
  if (batch.updates.length === 0) return null;
  for (const update of batch.updates) await actOn(listener, listener.inbound.handle(update));
  if (batch.cursor !== undefined && batch.cursor !== cursor) listener.offsets.write(batch.cursor);
  return { cursor: batch.cursor };
}

/**
 * What the core says of `event`, or an error when the core accepts none.
 * @param listener the listener that was handed the event
 * @param listener.inbound the core's inbound handler
 * @param event the event a test queued
 */
function acceptedBy({ inbound }: Listener, event: InboundEvent): Handled {
  if (!hasFeatures(inbound, "accept")) throw new TypeError("fake provider: the core's inbound accepts no events");
  return inbound.accept(event);
}

async function actOn({ provider, deleted, onForward }: Listener, action: Handled): Promise<void> {
  if (action.action === "reply") {
    if (action.deleteMessage !== null) deleted.push(action.deleteMessage);
    await provider.send({ text: action.text });
  } else if (action.action === "forward") await onForward(action.accepted);
}

/**
 * An update's id: `updateId` as a test writes it, or `update_id` as the wire's updates carry it, which is what the core's inbound reads.
 * @param update the update, as a test or the wire writes it
 */
const idOf = (update: FakeUpdate): number => Number(update.updateId ?? update.update_id);
