import type { ChatIds, ChatSettingsWithToken, Destinations, ProviderParts, TelegramProviderOptions } from "./send.types.ts";
import { AUDIENCE, AUDIENCES } from "./send/audience.ts";
import type { ChatFor } from "./send/audience.types.ts";
import { TELEGRAM_API } from "./send/bot-api.ts";
import type { Wire } from "./send/bot-api.types.ts";
import { MAX_PARTS, TELEGRAM_MAX_MESSAGE } from "./send/parts.ts";
import { sendMessage } from "./send/send-message.ts";
import type { SendRequest } from "./send/send-message.types.ts";
import { clearKeyboardIn, editIn, pinIn } from "./send/sent-message.ts";
import type { EditRequest, PinRequest } from "./send/sent-message.types.ts";

/**
 * The Telegram provider (A11-162), sending: how it is built from its settings. `send/` holds each thing it does, and the calls to the Bot API.
 */

/**
 * The Telegram provider, sending only (`poll.ts` adds listening). Every string that reaches `log` is either a number-only line or a `TelegramSendError` message, scrubbed where it is built (`request`, `answerOf`).
 * Each audience has its own chat: an announcement goes to the channel when there is one, and to the chairman's chat when there is not, as every message did before the channel existed.
 * The keyboard goes on the first part only, since that part's id is the `messageRef` the ledger keeps and a press is routed by the message it sits under.
 * The asks list is one message per ask, ticked in place when resolved, plus one pinned message listing what is open. `edit` and `pin` act in the destination's chat, since a message id means something only inside its own chat: an edit that guessed the chat would rewrite another message.
 * An edit is one message, so it refuses past `TELEGRAM_MAX_MESSAGE`. It carries no `reply_markup`, so Telegram takes the keyboard off with it: a resolved ask has nothing left to press.
 * A pin is bookkeeping and never rings, and `pinChatMessage` adds to the pinned list and replaces nothing, so a caller pins the list once and edits it in place.
 * @param given the provider's settings: its token, chats, fetch, log and the request pieces
 * @param given.token the bot's token, as a `Secret`
 * @param given.chatId the chairman's chat id
 * @param given.announcementsChatId the announcements channel's id, when there is one
 * @param given.fetch the fetch the requests go through, before redaction
 * @param given.sleep the pause between parts and between retries
 * @param given.log where the lines go
 * @param given.apiBase the address of the Bot API
 * @param given.deadline the request's clock, injected like `sleep`
 * @param given.redactingFetch the wrapper that scrubs the token from what the fetch does
 */
export function createTelegramProvider({ token, chatId, announcementsChatId, fetch: fetchImpl = globalThis.fetch, sleep = defaultSleep, log = defaultLog, apiBase = TELEGRAM_API, deadline = AbortSignal.timeout, redactingFetch }: TelegramProviderOptions) {
  checkSettings({ token, chatId, announcementsChatId });
  const { chatFor, destinations } = destinationsOf({ chatId, announcementsChatId });
  const wire: Wire = { token, guardedFetch: redactingFetch(fetchImpl, token), apiBase, deadline, sleep, note: log };
  return providerFrom({ wire, chatId, chatFor, destinations });
}

function checkSettings({ token, chatId, announcementsChatId }: ChatSettingsWithToken): void {
  if (typeof token?.reveal !== "function") throw new TypeError("createTelegramProvider: token must be a Secret (createSecret / readSecretFile)");
  if (([undefined, null, ""] as unknown[]).includes(chatId)) throw new TypeError("createTelegramProvider: chatId is required");
  if (announcementsChatId === null || announcementsChatId === "") throw new TypeError("createTelegramProvider: announcementsChatId, when given, must be a chat id");
}

function destinationsOf({ chatId, announcementsChatId = chatId }: ChatIds): Destinations {
  const chatFor: ChatFor = { [AUDIENCE.ask]: chatId, [AUDIENCE.announcement]: announcementsChatId };
  return { chatFor, destinations: new Set(Object.values(chatFor).map(String)).size };
}

function providerFrom({ wire, chatId, chatFor, destinations }: ProviderParts) {
  const hasChannel = destinations === AUDIENCES.length;
  return {
    id: "telegram",
    capabilities: capabilitiesOf(destinations),
    clearKeyboard: (messageRef: string) => clearKeyboardIn(wire, chatId, messageRef),
    edit: (given: EditRequest) => editIn(wire, chatFor, given),
    pin: (given: PinRequest) => pinIn(wire, chatFor, given),
    send: (message: SendRequest) => sendMessage({ wire, chatFor, hasChannel, message }),
  };
}

function capabilitiesOf(destinations: number) {
  return Object.freeze({
    silent: true, buttons: true, replies: true, conversation: false, edit: true, pin: true,
    maxText: TELEGRAM_MAX_MESSAGE * MAX_PARTS, ratePerSecond: 1, destinations,
  });
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

function defaultLog(line: string) {
  console.error(line);
}
