import { knownAudience } from "./audience.ts";
import type { ChatFor } from "./audience.types.ts";
import { callOnce } from "./bot-api.ts";
import type { Wire } from "./bot-api.types.ts";
import { TELEGRAM_MAX_MESSAGE } from "./parts.ts";
import { isNotModified } from "./send-error.ts";
import type { EditOutcome, EditRequest, PinOutcome, PinRequest } from "./sent-message.types.ts";

export async function clearKeyboardIn(wire: Wire, chatId: number | string, messageRef: string): Promise<void> {
  try {
    const messageId = messageIdOf(messageRef);
    await callOnce(wire, "editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
  } catch (error) {
    if (!isNotModified(error)) throw error;
  }
}

export async function editIn(wire: Wire, chatFor: ChatFor, { messageRef, text, audience }: EditRequest): Promise<EditOutcome> {
  const chat = chatFor[knownAudience(audience)];
  refuseUnsendableEdit(text);
  const messageId = messageIdOf(messageRef);
  return editText(wire, { chat_id: chat, message_id: messageId, text }, messageRef);
}

function refuseUnsendableEdit(text: string): void {
  if (typeof text !== "string" || text === "") throw new RangeError("telegram: text is empty");
  if (text.length > TELEGRAM_MAX_MESSAGE) throw new RangeError(`telegram: an edit is one message and ${text.length} characters exceeds ${TELEGRAM_MAX_MESSAGE}`);
}

export async function pinIn(wire: Wire, chatFor: ChatFor, { messageRef, audience }: PinRequest): Promise<PinOutcome> {
  const chat = chatFor[knownAudience(audience)];
  await callOnce(wire, "pinChatMessage", { chat_id: chat, message_id: messageIdOf(messageRef), disable_notification: true });
  return { messageRef };
}

/**
 * Asks Telegram for the edit `payload` describes, over `wire`. A text that was already that is no failure: the answer's `unchanged` says so, with the `messageRef` given.
 * @param wire the HTTP calls of the provider
 * @param payload the edit Telegram is asked for
 * @param messageRef the id of the message edited, as it was sent
 */
async function editText(wire: Wire, payload: Record<string, unknown>, messageRef: string): Promise<EditOutcome> {
  try {
    await callOnce(wire, "editMessageText", payload);
    return { messageRef, unchanged: false };
  } catch (error) {
    if (isNotModified(error)) return { messageRef, unchanged: true };
    throw error;
  }
}

/**
 * Returns the id a `messageRef` names, or refuses it before any request is made
 * @param messageRef the id of a sent message, as text
 */
function messageIdOf(messageRef: string): number {
  const messageId = /^\d+$/.test(messageRef) ? Number(messageRef) : NaN;
  if (messageId === 0 || !Number.isSafeInteger(messageId)) throw new TypeError(`telegram: ${JSON.stringify(messageRef)} is not a message id`);
  return messageId;
}
