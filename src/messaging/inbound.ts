import { createHash } from "node:crypto";
import { classifyText, VERDICT } from "./classify.ts";
import type { InboundEvent } from "./providers/provider-contract.types.ts";

const BRAND = Symbol("chairman-accepted-update");
/** What was minted, and for whom. */
const MINTED: WeakMap<object, { userId: number; chatId: number; }> = new WeakMap();

/** The reasons an update is dropped on identity or shape. Distinct, so a ledger reader can tell a stranger from an edit. */
export const DROP_REASON = Object.freeze({
  malformed: "malformed",
  unsupportedType: "unsupported-type",
  edited: "edited",
  channelPost: "channel-post",
  noSender: "no-sender",
  wrongUser: "wrong-user",
  notPrivateChat: "not-private-chat",
  wrongChat: "wrong-chat",
  forwarded: "forwarded",
  notText: "not-text",
  unknownCallbackData: "unknown-callback-data",
  noIdentity: "no-identity",
  wrongIdentity: "wrong-identity",
});

const OPTION_PREFIX = "ans:";
const ACTION_PREFIX = "act:";
/** The same shape `parseChairmanOptions` accepts for an option id (`sources/requests.ts` `OPTION_ID`); `inbound.test.mjs` pins the two together, because this module is a leaf and does not import it. */
const OPTION_ID_SHAPE = /^[A-Za-z0-9_-]{1,16}$/;
/** The fixed words a button may carry beside an option id: the closed set of the chairman's point 5 (Approve, Done, Stuck, Later, Explain more, Do it for me). */
export const BUTTON_ACTIONS = Object.freeze(["approve", "done", "stuck", "later", "explain", "forme"]);

/**
 * What a button offering that option carries as `callback_data`.
 * @param optionId the option's id
 */
export function optionData(optionId: string): string {
  return `${OPTION_PREFIX}${optionId}`;
}

/**
 * What a button for that word (one of `BUTTON_ACTIONS`) carries as `callback_data`.
 * @param action one of `BUTTON_ACTIONS`
 */
export function actionData(action: string): string {
  return `${ACTION_PREFIX}${action}`;
}

const KNOWN_CHAT_TYPES = new Set(["private", "group", "supergroup", "channel"]);
const FORWARD_FIELDS = ["forward_origin", "forward_date", "forward_from", "forward_from_chat", "forward_sender_name", "forward_from_message_id"];
const EDIT_TYPES = new Set(["edited_message"]);
const CHANNEL_TYPES = new Set(["channel_post", "edited_channel_post"]);
/** The updates that say a CHAT exists and carry nothing anybody said in it for this module to act on. */
const CHAT_NOTICE_TYPES = new Set(["my_chat_member", "channel_post"]);
/** A private chat is the chairman's or a stranger's, and `acceptUpdate` judges it; only a place the bot was put is worth remembering. */
const NOTICED_CHAT_TYPES = new Set(["group", "supergroup", "channel"]);
/** What `my_chat_member.new_chat_member.status` says when the bot is no longer in the chat: a chat it left is not one to post to. */
const GONE_STATUSES = new Set(["left", "kicked"]);
/** Telegram's own limit on a chat title; a longer one did not come from Telegram. */
const TITLE_LIMIT = 128;
/** The ledger line's `direction`. Not `in`: it is no message, so nothing that counts or dedupes inbound messages sees it. */
const CHAT_SEEN = "chat-seen";

/** A chat the bot was put in, as the ledger holds it. `title` is the chat's name, which is not a secret, and null when there is none. */
export type ChatSeen = { chatId: number; type: string; title: string | null };

/**
 * The check the chairman-attributed writer makes: this module minted it, after classifying it, for THIS chairman.
 *
 * `chairman` is the ids the CALLER is configured with, never read off the value.
 * @throws {TypeError} when the chairman's ids are not both safe integers: a check that cannot say who it checks for is not run
  * The brand is a module-private Symbol that a copy does not carry, and the registry holds the ids a value was minted for, since the brand alone does not say which chairman was checked.
  * @param value what the caller holds, which may be anything
  * @param chairman the ids the caller is configured with
  * @param chairman.userId the chairman's user id
  * @param chairman.chatId the chairman's chat id
 */
export function isAccepted(value: unknown, chairman: { userId: number; chatId: number; }): boolean {
  const { userId, chatId } = checkedChairman({ chairman });
  if (!isObject(value)) return false;
  const minted = MINTED.get(value);
  return minted !== undefined && minted.userId === userId && minted.chatId === chatId && (value as Record<symbol, unknown>)[BRAND] === true;
}

function isObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * @throws {TypeError} when the chairman's ids are not both safe integers: with an id missing, "the sender's id equals the chairman's" would
 *   be `null === undefined`-shaped and an update with no sender could be accepted by accident.
  * @param need what is checked
  * @param need.chairman the ids the caller is configured with
  * @param need.chairman.userId the chairman's user id
  * @param need.chairman.chatId the chairman's chat id
 */
function checkedChairman({ chairman }: { chairman: { userId: number; chatId: number; }; }) {
  if (!isObject(chairman) || safeId(chairman.userId) === null || safeId(chairman.chatId) === null) {
    throw new TypeError("acceptUpdate: chairman.userId and chairman.chatId must both be integers");
  }
  return chairman;
}

/**
 * An id only when it is a safe integer; anything else is attacker text and is not recorded.
 * @param value what was read from the update
 */
function safeId(value: unknown): number | null {
  return Number.isSafeInteger(value) ? value as number : null;
}

/** What the ledger may say about an update. Never the text. */
export type Facts = {
  updateId: number | null; userId: number | null; chatId: number | null; chatType: string | null; kind: string | null;
  length: number | null; sha256: string | null;
  /** The provider's declared identity, on an `InboundEvent`'s line only. */
  from?: string | null;
};
export type Acceptance = { ok: true; accepted: Readonly<Record<string, any>>; facts: Facts } | { ok: false; reason: string; facts: Facts };

export type Handled =
  | { action: "replayed"; updateId: number }
  | { action: "ignore"; reason: string; chatId: number | null; chatType: string | null }
  | { action: "noted"; chatId: number; recorded: boolean }
  | { action: "forward"; accepted: Readonly<Record<string, any>> }
  | { action: "reply"; reason: string; text: string; chatId: number; deleteMessage: { chatId: number; messageId: number | null } | null };

/**
 * `ledger` is `createLedger(...)` from ./ledger.ts (its `append` and `read`). Its `now` stamps the lines, so a test owns the clock. `identity` is the
 * provider's, which `accept` checks an `InboundEvent` against; with none, every event is dropped.
  * The ledger is the memory of what was handled, so a restarted listener handed the same batch acts on none of it twice.
  * A chat already recorded writes no second line, and a chat notice is answered `noted`, not `ignore`, which names a chat and so would have the listener leave it.
  * A button's data is classified by vocabulary and not as text, and a withheld message is a secret nobody is sure of, so it is handled as one.
  * The line is written before the caller is told what to do: a crash between the two loses one message and never repeats one.
  * A secret's line holds no hash, since a hash of a bare password is a dictionary away from the password.
  * @param need what the inbound listener is built from
  * @param need.ledger the ledger the lines are appended to
  * @param need.ledger.append appends one line
  * @param need.ledger.read reads every line
  * @param need.chairman the ids the chairman is configured with
  * @param need.chairman.userId the chairman's user id
  * @param need.chairman.chatId the chairman's chat id
  * @param need.identity the provider's declared identity, if any
 */
export function createInbound({ ledger, chairman, identity }: {
        ledger: { append: (entry: Record<string, unknown>) => Record<string, any>; read: () => Record<string, any>[]; };
        chairman: { userId: number; chatId: number; };
        identity?: Readonly<{ from: string }>;
    }) {
  checkedChairman({ chairman });
  const book = inboundBook({ ledger, chairman, identity, lines: ledger.read() });
  return {
    accept: (event: InboundEvent | unknown): Handled => acceptInbound(book, event),
    handle: (update: unknown): Handled => handleInbound(book, update),
  };
}

type InboundLedger = Parameters<typeof createInbound>[0]["ledger"];

type InboundBook = {
  ledger: InboundLedger;
  chairman: { userId: number; chatId: number; };
  declared: string | null;
  seen: Set<unknown>;
  heard: Set<unknown>;
  knownChats: Set<unknown>;
};

function inboundBook({ ledger, chairman, identity, lines }: { ledger: InboundLedger; chairman: { userId: number; chatId: number; }; identity: Readonly<{ from: string }> | undefined; lines: Record<string, any>[] }): InboundBook {
  const taken = lines.filter((line) => line.direction === "in" && Number.isSafeInteger(line.updateId));
  return {
    ledger, chairman,
    declared: typeof identity?.from === "string" && identity.from !== "" ? identity.from : null,
    seen: new Set(taken.filter((line) => line.from === undefined).map((line) => line.updateId)),
    heard: new Set(taken.filter((line) => line.from !== undefined).map((line) => line.updateId)),
    knownChats: new Set(chatsSeen(lines).map((chat) => chat.chatId)),
  };
}

function acceptInbound(book: InboundBook, event: InboundEvent | unknown): Handled {
  const updateId = isObject(event) ? safeId(event.id) : null;
  if (updateId !== null && book.heard.has(updateId)) return { action: "replayed", updateId };
  const acceptance = acceptEvent(event, { declared: book.declared, chairman: book.chairman });
  if (acceptance.ok) return classified(book, acceptance.accepted, acceptance.facts);
  return dropped(book, acceptance.facts, acceptance.reason);
}

function handleInbound(book: InboundBook, update: unknown): Handled {
  const updateId = isObject(update) ? safeId(update.update_id) : null;
  if (updateId !== null && book.seen.has(updateId)) return { action: "replayed", updateId };
  const notice = chatNotice(update, book.chairman);
  if (notice !== null) return noted(book, notice);
  const acceptance = acceptUpdate(update, { chairman: book.chairman });
  if (acceptance.ok) return classified(book, acceptance.accepted, acceptance.facts);
  return dropped(book, acceptance.facts, acceptance.reason);
}

function classified(book: InboundBook, accepted: Readonly<Record<string, any>>, facts: Facts): Handled {
  if (accepted.kind === "button" && parseButtonData(accepted.data) === null) return dropped(book, facts, DROP_REASON.unknownCallbackData);
  const result = accepted.kind === "button" ? { verdict: VERDICT.forward } : classifyText(accepted.text);
  if (result.verdict === VERDICT.forward) {
    record(book, facts, { verdict: VERDICT.forward, reason: null });
    return { action: "forward", accepted: mint(accepted, book.chairman) };
  }
  const secret = result.verdict === VERDICT.drop || result.verdict === VERDICT.withhold;
  record(book, facts, { verdict: result.verdict, reason: result.reason, hashed: !secret });
  const deleteMessage = secret && accepted.from === undefined ? { chatId: accepted.chatId, messageId: accepted.messageId } : null;
  return { action: "reply", reason: result.reason, text: result.reply, chatId: accepted.chatId, deleteMessage };
}

function record(book: InboundBook, facts: Facts, { verdict, reason, hashed = true }: { verdict: string; reason: string | null; hashed?: boolean; }) {
  book.ledger.append(inboundLine({ ...facts, verdict, reason, hashed }));
  if (facts.updateId !== null) (facts.from === undefined ? book.seen : book.heard).add(facts.updateId);
}

function dropped(book: InboundBook, facts: Facts, reason: string): Handled {
  record(book, facts, { verdict: VERDICT.drop, reason });
  return { action: "ignore", reason, chatId: facts.chatId, chatType: facts.chatType };
}

function noted(book: InboundBook, chat: ChatSeen): Handled {
  const recorded = !book.knownChats.has(chat.chatId);
  if (recorded) {
    book.ledger.append({ direction: CHAT_SEEN, chatId: chat.chatId, type: chat.type, title: chat.title });
    book.knownChats.add(chat.chatId);
  }
  return { action: "noted", chatId: chat.chatId, recorded };
}

/**
 * The line for one verdict. Ids are recorded only when they are integers; the content only as a length and (but for a secret) a hash; `from` only for an event.
  * A dropped message is attacker-chosen text, and a refused one may have been a secret the classifier half-recognised, so the line never holds the text.
  * @param need the fields of the line
  * @param need.updateId the provider's update id, if it is an integer
  * @param need.userId the sender's id, if it is an integer
  * @param need.chatId the chat's id, if it is an integer
  * @param need.chatType the chat's type, if it is a known one
  * @param need.kind whether a message or a button press
  * @param need.length the length of the text, if any
  * @param need.sha256 the hash of the text, if any
  * @param need.from the declared identity, for an event only
  * @param need.verdict the classifier's verdict
  * @param need.reason why it was dropped or withheld, if it was
  * @param need.hashed whether the hash is kept
 */
function inboundLine({ updateId, userId, chatId, chatType, kind, length, sha256, from, verdict, reason, hashed }: Facts & { verdict: string; reason: string | null; hashed: boolean; }) {
  return { direction: "in", updateId, verdict, reason, kind, userId, chatId, chatType, length, sha256: hashed ? sha256 : null, ...(from === undefined ? {} : { from }) };
}

/**
 * The identity check for an `InboundEvent`, the counterpart of `acceptUpdate`, for a provider with no user and chat id: the `event`'s `from` must be the
 * `declared` one. What it mints is for `chairman`, so `isAccepted` and everything after it are unchanged, and also carries `from`: no user or chat was
 * checked. The line's `from` is the DECLARED identity, never the event's, since what a drop claimed to be is a stranger's text. A button press gets no
 * `messageId`, so it can point at no message the organisation sent.
 */
function acceptEvent(event: unknown, { declared, chairman }: { declared: string | null; chairman: { userId: number; chatId: number; }; }): Acceptance {
  const content = eventContent(event);
  const updateId = isObject(event) ? safeId(event.id) : null;
  const facts: Facts = { updateId, userId: null, chatId: null, chatType: null, kind: content?.kind ?? null, from: declared, ...describeContent(content?.words) };
  if (updateId === null || content === null) return { ok: false, reason: DROP_REASON.malformed, facts };
  if (declared === null) return { ok: false, reason: DROP_REASON.noIdentity, facts };
  if ((event as Record<string, unknown>).from !== declared) return { ok: false, reason: DROP_REASON.wrongIdentity, facts };
  const { kind, words } = content;
  const said = kind === "button" ? { messageId: null, data: words, callbackQueryId: null } : { messageId: updateId, text: words };
  return { ok: true, facts, accepted: Object.freeze({ kind, updateId, userId: chairman.userId, chatId: chairman.chatId, replyToMessageId: null, from: declared, ...said }) };
}

/** The kind of `event` and its words (a message's text, a button's data), or null when it is not a well-formed event. */
function eventContent(event: unknown): { kind: "message" | "button"; words: string; } | null {
  if (!isObject(event) || typeof event.from !== "string") return null;
  if (event.kind !== "message" && event.kind !== "button") return null;
  const words = event.kind === "message" ? event.text : event.data;
  return typeof words === "string" && words !== "" ? { kind: event.kind, words } : null;
}

/**
 * Identity, and nothing else: whether this update is the chairman speaking in the chairman's own private chat. **Not the classifier, and
 * what it returns is NOT `isAccepted`**: only `createInbound(...).handle` mints, and only after the classifier has said forward.
 *
 * Dropped, each with its own reason: a message from anyone but the chairman; the chairman in a group, supergroup or channel; the
 * chairman in a private chat that is not the paired one; an edit; a forward; a channel post; and every other update type.
 *
 * `update` is one entry of a provider's `updates`, Telegram's shape.
  * @param update one entry of a provider's updates, in Telegram's shape
  * @param options what the update is checked against
  * @param options.chairman the ids the chairman is configured with
  * @param options.chairman.userId the chairman's user id
  * @param options.chairman.chatId the chairman's chat id
 */
export function acceptUpdate(update: unknown, options: { chairman: { userId: number; chatId: number; }; }): Acceptance {
  const chairman = checkedChairman(options);
  const updateId = isObject(update) ? safeId(update.update_id) : null;
  const located = locatePayload(update);
  const facts: Facts = { updateId, userId: null, chatId: null, chatType: null, kind: "kind" in located ? located.kind : null, length: null, sha256: null };
  if ("drop" in located) return { ok: false, reason: located.drop, facts };
  return identifiedUpdate({ updateId, chairman, facts, kind: located.kind, payload: located.payload });
}

function identifiedUpdate({ updateId, chairman, facts, kind, payload }: { updateId: number | null; chairman: { userId: number; chatId: number; }; facts: Facts; kind: string; payload: Record<string, any>; }): Acceptance {
  const message = kind === "button" ? payload.message : payload;
  const chat = isObject(message) ? message.chat : undefined;
  Object.assign(facts, locatedFacts({ kind, payload, sender: payload.from, chat }));
  const reason = identityDrop({ sender: payload.from, chat, message, payload, kind, chairman });
  if (reason !== null) return { ok: false, reason, facts };
  return { ok: true, accepted: acceptedUpdateOf({ kind, updateId, chairman, message, payload }), facts };
}

function locatedFacts({ kind, payload, sender, chat }: { kind: string; payload: Record<string, any>; sender: unknown; chat: unknown; }) {
  return {
    userId: isObject(sender) ? safeId(sender.id) : null,
    chatId: isObject(chat) ? safeId(chat.id) : null,
    chatType: isObject(chat) && KNOWN_CHAT_TYPES.has(chat.type) ? chat.type : null,
    ...describeContent(kind === "button" ? payload.data : payload.text),
  };
}

function acceptedUpdateOf({ kind, updateId, chairman, message, payload }: { kind: string; updateId: number | null; chairman: { userId: number; chatId: number; }; message: Record<string, any>; payload: Record<string, any>; }) {
  const content = kind === "button" ? { data: payload.data, callbackQueryId: payload.id } : { text: payload.text };
  return Object.freeze({
    kind, updateId, userId: chairman.userId, chatId: chairman.chatId, messageId: safeId(message.message_id), replyToMessageId: replyTarget(kind, message), ...content,
  });
}

/**
 * Why this is not the chairman, or null when it is. A button's data and query id are what the answer acts on, so a press whose either is not a string is malformed.
  * @param need what the identity check reads
  * @param need.sender the sender of the update
  * @param need.chat the chat of the update
  * @param need.message the message of the update
  * @param need.payload the payload of the update
  * @param need.kind whether a message or a button press
  * @param need.chairman the ids the chairman is configured with
  * @param need.chairman.userId the chairman's user id
  * @param need.chairman.chatId the chairman's chat id
 */
function identityDrop({ sender, chat, message, payload, kind, chairman }: { sender: unknown; chat: unknown; message: unknown; payload: Record<string, any>; kind: string; chairman: { userId: number; chatId: number; }; }): string | null {
  if (!isObject(sender) || safeId(sender.id) === null) return DROP_REASON.noSender;
  if (sender.id !== chairman.userId) return DROP_REASON.wrongUser;
  if (!isObject(chat)) return DROP_REASON.malformed;
  const wrongChat = chatDrop(chat, chairman);
  if (wrongChat !== null) return wrongChat;
  if (!isObject(message)) return DROP_REASON.malformed;
  if (FORWARD_FIELDS.some((field) => field in message)) return DROP_REASON.forwarded;
  return contentDrop({ kind, message, payload });
}

function contentDrop({ kind, message, payload }: { kind: string; message: Record<string, any>; payload: Record<string, any>; }): string | null {
  const notText = kind === "message" && (typeof message.text !== "string" || message.text === "");
  if (notText) return DROP_REASON.notText;
  const isMalformedButton = kind === "button" && (typeof payload.data !== "string" || payload.data === "" || typeof payload.id !== "string");
  if (isMalformedButton) return DROP_REASON.malformed;
  return null;
}

/**
 * The reason this chat is not the chairman's.
  * @param chat the chat the update names
  * @param chairman the ids the chairman is configured with
  * @param chairman.userId the chairman's user id
  * @param chairman.chatId the chairman's chat id
 */
function chatDrop(chat: Record<string, any>, chairman: { userId: number; chatId: number; }): string | null {
  if (chat.type !== "private") return DROP_REASON.notPrivateChat;
  return chat.id === chairman.chatId ? null : DROP_REASON.wrongChat;
}

/**
 * The bot message a chairman's reply points at, so the answer to a request is routed from the value alone. Only a MESSAGE can be a reply: a press
 * sits under its message and says so with `messageId`. A target that is not a safe integer is attacker-shaped text and is null, as in `safeId`.
  * @param kind whether a message or a button press
  * @param message the message the update carries
 */
function replyTarget(kind: string, message: Record<string, any>): number | null {
  return kind === "message" && isObject(message.reply_to_message) ? safeId(message.reply_to_message.message_id) : null;
}

/**
 * What the ledger may hold about it: never the text.
 * @param content the text or data to describe
 */
function describeContent(content: unknown): { length: number | null; sha256: string | null; } {
  if (typeof content !== "string") return { length: null, sha256: null };
  return { length: content.length, sha256: createHash("sha256").update(content, "utf8").digest("hex") };
}

/**
 * What an update is, before anyone is asked who sent it.
  * No integer id means no dedupe, so a replay would act twice.
  * An update carries one payload: zero is nothing to act on, and two is not something the provider sends, so neither is guessed at.
  * @param update the update as the provider sent it
 */
function locatePayload(update: unknown): { drop: string; } | { kind: "message" | "button"; payload: Record<string, any>; } {
  if (!isObject(update)) return { drop: DROP_REASON.malformed };
  if (safeId(update.update_id) === null) return { drop: DROP_REASON.malformed };
  const payloads = Object.keys(update).filter((key) => key !== "update_id");
  if (payloads.length !== 1) return { drop: DROP_REASON.malformed };
  const [type] = payloads;
  if (EDIT_TYPES.has(type)) return { drop: DROP_REASON.edited };
  if (CHANNEL_TYPES.has(type)) return { drop: DROP_REASON.channelPost };
  if (type !== "message" && type !== "callback_query") return { drop: DROP_REASON.unsupportedType };
  return isObject(update[type]) ? { kind: type === "message" ? "message" : "button", payload: update[type] } : { drop: DROP_REASON.malformed };
}

/**
 * The accepted value. Frozen, branded, registered against the chairman it was minted for. Called only by `handle`, after the classifier.
  * @param fields the fields the value holds
  * @param target the chairman the value is minted for
  * @param target.userId the chairman's user id
  * @param target.chatId the chairman's chat id
 */
function mint(fields: Record<string, unknown>, { userId, chatId }: { userId: number; chatId: number; }): Readonly<Record<string, any>> {
  const value = { ...fields };
  Object.defineProperty(value, BRAND, { value: true, enumerable: false });
  MINTED.set(value, { userId, chatId });
  return Object.freeze(value);
}

/**
 * The chats the ledger has recorded, in the order they were first seen. THE ONE READER of the `chat-seen` line, beside its one writer
 * (`createInbound`), so `messaging:chats` and the dedupe below cannot disagree about what a line is.
  * @param lines the ledger lines, in the order they were written
 */
export function chatsSeen(lines: Record<string, any>[]): ChatSeen[] {
  const found = new Map<number, ChatSeen>();
  for (const line of lines) {
    if (line.direction !== CHAT_SEEN || safeId(line.chatId) === null || typeof line.type !== "string") continue;
    if (!found.has(line.chatId)) found.set(line.chatId, { chatId: line.chatId, type: line.type, title: typeof line.title === "string" ? line.title : null });
  }
  return [...found.values()];
}

/**
 * The chat a notice names, or null when the update is not a notice or names nothing worth remembering. PURE, and it reads the chat and
 * nothing else: not the post's text, not who sent it. Null is not a verdict: it hands the update to `acceptUpdate`, whose reasons
 * (`channel-post`, `unsupported-type`, `malformed`) are exactly what they were before a notice was recognised.
  * The chairman's own chat is `acceptUpdate`'s, whatever an update calls it.
  * @param update the update as the provider sent it
  * @param need what the notice is read against
  * @param need.chatId the chairman's own chat id
 */
function chatNotice(update: unknown, { chatId: chairmanChatId }: { chatId: number; }): ChatSeen | null {
  if (!isObject(update) || safeId(update.update_id) === null) return null;
  const types = Object.keys(update).filter((key) => key !== "update_id");
  if (types.length !== 1 || !CHAT_NOTICE_TYPES.has(types[0])) return null;
  const notice = update[types[0]];
  if (!isObject(notice) || !isObject(notice.chat) || !NOTICED_CHAT_TYPES.has(notice.chat.type)) return null;
  if (isObject(notice.new_chat_member) && GONE_STATUSES.has(notice.new_chat_member.status)) return null;
  const chatId = safeId(notice.chat.id);
  if (chatId === null || chatId === chairmanChatId) return null;
  return { chatId, type: notice.chat.type, title: safeTitle(notice.chat.title) };
}

/**
 * A title as text a terminal can show: a string, without control characters, and no longer than Telegram allows. It is a stranger's to choose.
 * @param value the title as Telegram sent it
 */
function safeTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\p{Cc}/gu, " ").trim().slice(0, TITLE_LIMIT);
  return text === "" ? null : text;
}

/**
 * The one reading of a button's data. PURE, and null for everything outside the vocabulary: no prefix, an id of the wrong shape, a word not in the set.
  * Button data is read back from Telegram, so it is the chat's and not the organisation's: a press the organisation never drew must reach nothing.
  * @param data the button's callback data
 */
export function parseButtonData(data: unknown): { kind: "option"; id: string; } | { kind: "action"; name: string; } | null {
  if (typeof data !== "string") return null;
  if (data.startsWith(OPTION_PREFIX)) {
    const id = data.slice(OPTION_PREFIX.length);
    return OPTION_ID_SHAPE.test(id) ? { kind: "option", id } : null;
  }
  const name = data.startsWith(ACTION_PREFIX) ? data.slice(ACTION_PREFIX.length) : null;
  return name !== null && BUTTON_ACTIONS.includes(name) ? { kind: "action", name } : null;
}
