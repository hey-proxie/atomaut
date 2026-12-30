/**
 * THE IDENTITY CHECK FOR A TELEGRAM UPDATE: whether it is the chairman speaking in the chairman's own private chat, and each reason it is not.
 */

import type { Acceptance, Accepted, AcceptedUpdateSite, ChairmanIds, ContentDropSite, Facts, IdentifiedUpdate, IdentityDropSite, LocatedFactsSite, LocatedPayload, UpdateCheck, UpdatePart } from "../inbound.types.ts";
import { DROP_REASON } from "./drop-reason.ts";
import { checkedChairman, describeContent, isObject, safeId } from "./wire-values.ts";

const KNOWN_CHAT_TYPES = new Set<unknown>(["private", "group", "supergroup", "channel"]);

const FORWARD_FIELDS = ["forward_origin", "forward_date", "forward_from", "forward_from_chat", "forward_sender_name", "forward_from_message_id"];

const EDIT_TYPES = new Set(["edited_message"]);

const CHANNEL_TYPES = new Set(["channel_post", "edited_channel_post"]);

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
export function acceptUpdate(update: unknown, options: UpdateCheck): Acceptance {
  const chairman = checkedChairman(options);
  const updateId = isObject(update) ? safeId(update.update_id) : null;
  const located = locatePayload(update);
  const facts: Facts = { updateId, userId: null, chatId: null, chatType: null, kind: "kind" in located ? located.kind : null, length: null, sha256: null };
  if ("drop" in located) return { ok: false, reason: located.drop, facts };
  return identifiedUpdate({ updateId, chairman, facts, kind: located.kind, payload: located.payload });
}

function identifiedUpdate({ updateId, chairman, facts, kind, payload }: IdentifiedUpdate): Acceptance {
  const message = kind === "button" ? payload.message : payload;
  const chat = isObject(message) ? message.chat : undefined;
  Object.assign(facts, locatedFacts({ kind, payload, sender: payload.from, chat }));
  const reason = identityDrop({ sender: payload.from, chat, message, payload, kind, chairman });
  if (reason !== null || !isObject(message)) return { ok: false, reason: reason ?? DROP_REASON.malformed, facts };
  return { ok: true, accepted: acceptedUpdateOf({ kind, updateId, chairman, message, payload }), facts };
}

function locatedFacts({ kind, payload, sender, chat }: LocatedFactsSite) {
  return {
    userId: isObject(sender) ? safeId(sender.id) : null,
    chatId: isObject(chat) ? safeId(chat.id) : null,
    chatType: isObject(chat) && KNOWN_CHAT_TYPES.has(chat.type) ? String(chat.type) : null,
    ...describeContent(kind === "button" ? payload.data : payload.text),
  };
}

function acceptedUpdateOf({ kind, updateId, chairman, message, payload }: AcceptedUpdateSite): Accepted {
  const base = { updateId, userId: chairman.userId, chatId: chairman.chatId, messageId: safeId(message.message_id), replyToMessageId: replyTarget(kind, message) };
  if (kind === "button") return Object.freeze({ ...base, kind, data: String(payload.data), callbackQueryId: String(payload.id) });
  return Object.freeze({ ...base, kind, text: String(payload.text) });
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
 */
function identityDrop({ sender, chat, message, payload, kind, chairman }: IdentityDropSite): string | null {
  if (!isObject(sender) || safeId(sender.id) === null) return DROP_REASON.noSender;
  if (sender.id !== chairman.userId) return DROP_REASON.wrongUser;
  if (!isObject(chat)) return DROP_REASON.malformed;
  const wrongChat = chatDrop(chat, chairman);
  if (wrongChat !== null) return wrongChat;
  if (!isObject(message)) return DROP_REASON.malformed;
  if (FORWARD_FIELDS.some((field) => Object.hasOwn(message, field))) return DROP_REASON.forwarded;
  return contentDrop({ kind, message, payload });
}

function contentDrop({ kind, message, payload }: ContentDropSite): string | null {
  const isNotText = kind === "message" && (typeof message.text !== "string" || message.text === "");
  if (isNotText) return DROP_REASON.notText;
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
function chatDrop(chat: UpdatePart, chairman: ChairmanIds): string | null {
  if (chat.type !== "private") return DROP_REASON.notPrivateChat;
  return chat.id === chairman.chatId ? null : DROP_REASON.wrongChat;
}

/**
 * The bot message a chairman's reply points at, so the answer to a request is routed from the value alone. Only a MESSAGE can be a reply: a press
 * sits under its message and says so with `messageId`. A target that is not a safe integer is attacker-shaped text and is null, as in `safeId`.
  * @param kind whether a message or a button press
  * @param message the message the update carries
 */
function replyTarget(kind: string, message: UpdatePart): number | null {
  return kind === "message" && isObject(message.reply_to_message) ? safeId(message.reply_to_message.message_id) : null;
}

/**
 * What an update is, before anyone is asked who sent it.
  * No integer id means no dedupe, so a replay would act twice.
  * An update carries one payload: zero is nothing to act on, and two is not something the provider sends, so neither is guessed at.
  * @param update the update as the provider sent it
 */
function locatePayload(update: unknown): LocatedPayload {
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
