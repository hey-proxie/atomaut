/**
 * THE CHATS THE BOT WAS PUT IN (a11ign/a11ign#4743): what a notice names, and what the ledger remembers of it.
 */

import type { ChairmanChat, ChatSeen } from "../inbound.types.ts";
import type { LedgerLine } from "../ledger/ledger.types.ts";
import { isObject, safeId } from "./wire-values.ts";

/** The updates that say a CHAT exists and carry nothing anybody said in it for this module to act on. */
const CHAT_NOTICE_TYPES = new Set<unknown>(["my_chat_member", "channel_post"]);

/** A private chat is the chairman's or a stranger's, and `acceptUpdate` judges it; only a place the bot was put is worth remembering. */
const NOTICED_CHAT_TYPES = new Set<unknown>(["group", "supergroup", "channel"]);

/** What `my_chat_member.new_chat_member.status` says when the bot is no longer in the chat: a chat it left is not one to post to. */
const GONE_STATUSES = new Set<unknown>(["left", "kicked"]);

/** Telegram's own limit on a chat title; a longer one did not come from Telegram. */
const TITLE_LIMIT = 128;

/** The ledger line's `direction`. Not `in`: it is no message, so nothing that counts or dedupes inbound messages sees it. */
export const CHAT_SEEN = "chat-seen";

/**
 * The chats the ledger has recorded, in the order they were first seen. THE ONE READER of the `chat-seen` line, beside its one writer
 * (`createInbound`), so `messaging:chats` and the dedupe below cannot disagree about what a line is.
  * @param lines the ledger lines, in the order they were written
 */
export function chatsSeen(lines: LedgerLine[]): ChatSeen[] {
  const found = new Map<number, ChatSeen>();
  for (const line of lines) {
    const seen = chatSeenBy(line);
    if (seen !== null && !found.has(seen.chatId)) found.set(seen.chatId, seen);
  }
  return found.values().toArray();
}

/**
 * The chat one ledger line records, or null when it is no `chat-seen` line.
 * @param line one line of the ledger
 */
function chatSeenBy(line: LedgerLine): ChatSeen | null {
  const chatId = safeId(line.chatId);
  if (chatId === null || line.direction !== CHAT_SEEN || typeof line.type !== "string") return null;
  return { chatId, type: line.type, title: typeof line.title === "string" ? line.title : null };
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
export function chatNotice(update: unknown, { chatId: chairmanChatId }: ChairmanChat): ChatSeen | null {
  if (!isObject(update) || safeId(update.update_id) === null) return null;
  const types = Object.keys(update).filter((key) => key !== "update_id");
  if (types.length !== 1 || !CHAT_NOTICE_TYPES.has(types[0])) return null;
  const notice = update[types[0]];
  if (!isObject(notice) || !isObject(notice.chat) || !NOTICED_CHAT_TYPES.has(notice.chat.type)) return null;
  if (isObject(notice.new_chat_member) && GONE_STATUSES.has(notice.new_chat_member.status)) return null;
  const chatId = safeId(notice.chat.id);
  if (chatId === null || chatId === chairmanChatId) return null;
  return { chatId, type: String(notice.chat.type), title: safeTitle(notice.chat.title) };
}

/**
 * A title as text a terminal can show: a string, without control characters, and no longer than Telegram allows. It is a stranger's to choose.
 * @param value the title as Telegram sent it
 */
function safeTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replaceAll(/\p{Cc}/gu, " ").trim().slice(0, TITLE_LIMIT);
  return text === "" ? null : text;
}
