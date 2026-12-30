import type { SentResult } from "../wire.types.ts";
import { audienceOf } from "./audience.ts";
import { callOnce, refused } from "./bot-api.ts";
import type { Wire } from "./bot-api.types.ts";
import { partsOf } from "./parts.ts";
import { keyboardOf, payloadFor } from "./payload.ts";
import { TelegramSendError } from "./send-error.ts";
import type { PartProgress, PartsSend, SendInput, SendOutcome } from "./send-message.types.ts";

/** Telegram asks for 1 message per second per chat; the parts of one `send` keep to it, so a long body does not provoke a 429 of its own. */
const PART_SPACING_MS = 1000;

export async function sendMessage({ wire, chatFor, hasChannel, message }: SendInput): Promise<SendOutcome> {
  const parts = partsOf(message?.text);
  const audience = audienceOf(message, { hasChannel });
  const isSilent = message.silent === true;
  const messageRefs = await sendParts({ wire, parts, chat: chatFor[audience], silent: isSilent, replyTo: message.replyTo, keyboard: keyboardOf(message.actions) });
  return { messageRef: messageRefs[0], silent: isSilent, messageRefs, audience };
}

async function sendParts({ wire, parts, chat, silent, replyTo, keyboard }: PartsSend): Promise<string[]> {
  const messageRefs: string[] = [];
  for (const [index, part] of parts.entries()) {
    if (index > 0) await wire.sleep(PART_SPACING_MS);
    try {
      messageRefs.push(await sendPart(wire, payloadFor({ chatId: chat, text: part, silent, replyTo: index === 0 ? replyTo : undefined, keyboard: index === 0 ? keyboard : undefined })));
    } catch (error) {
      throw partial(error, { index, total: parts.length });
    }
  }
  return messageRefs;
}

/**
 * One part of a message.
 * Returns the messageRef
 * @param wire the HTTP calls of the provider
 * @param payload what is posted
 */
async function sendPart(wire: Wire, payload: Record<string, unknown>): Promise<string> {
  const result = await callOnce(wire, "sendMessage", payload);
  const messageId = isSentResult(result) ? result.message_id : undefined;
  if (!Number.isSafeInteger(messageId)) throw refused(wire, new TelegramSendError("telegram sendMessage failed: no message_id in the reply"), { retried: false });
  return String(messageId);
}

const isSentResult = (result: unknown): result is SentResult => result !== null && typeof result === "object";

/**
 * Says how much of a split message was already delivered when a later part failed: the core retries a failed send whole, so the
 * chairman may see the earlier parts twice, and an error that does not say so hides the cause of the duplicate.
 * @param error the failure of the part that did not go
 * @param progress how far the split message got
 * @param progress.index the part that failed, counted from 0
 * @param progress.total how many parts the message has
 */
function partial(error: unknown, { index, total }: PartProgress): unknown {
  if (index === 0 || !(error instanceof TelegramSendError)) return error;
  const wrapped = new TelegramSendError(`${error.message} (part ${index + 1} of ${total}; the ${index} before it WERE delivered)`, { status: error.status, retryAfter: error.retryAfter });
  return wrapped;
}
