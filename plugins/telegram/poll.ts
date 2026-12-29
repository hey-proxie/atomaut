import type { ListenOptions } from "../../src/messaging/providers/provider-contract.types.ts";
import type { DeleteTarget, PollingParts, PollingProviderOptions } from "./poll.types.ts";
import { callerFor } from "./poll/bot-caller.ts";
import type { Caller } from "./poll/bot-caller.types.ts";
import { runListener } from "./poll/listener.ts";
import { LONG_POLL_SECONDS, pollUnlessAborted } from "./poll/long-poll.ts";
import { createTelegramProvider } from "./send.ts";
import { TELEGRAM_API } from "./send/bot-api.ts";
export { TelegramApiError } from "./telegram-api-error.ts";

/**
 * The Telegram provider with its inbound half: the sender of `send.ts` plus a long poll and the calls the listener answers with. `poll/` holds the Bot API caller, the long poll and the listener's loop.
 */

/**
 * The send-only provider plus the inbound half: `poll(cursor, signal)` per docs/messaging.md, and the four calls the listener makes in
 * answer to what `inbound.handle` says to do. `chatId` is the chairman's, which `send` speaks to.
 * It opens no inbound port: the listener asks Telegram, and Telegram never calls it.
 * `poll` returns at once with nothing when its signal is aborted, so the listener's shutdown does not wait out a long poll.
 * @param options the provider's settings
 * @param options.token the bot token
 * @param options.chatId the chairman's chat
 * @param options.announcementsChatId the announcements chat, when there is one
 * @param options.fetch the fetch seam the requests go through
 * @param options.sleep the wait seam the listener's retries use
 * @param options.log where log lines go
 * @param options.apiBase the Bot API's base address
 * @param options.listenSeconds how long Telegram holds each long poll open
 * @param options.redactingFetch the fetch that scrubs the token from what it sends
 */
export function createTelegramPollingProvider(options: PollingProviderOptions) {
  const { token, fetch: fetchImpl = globalThis.fetch, apiBase = TELEGRAM_API, listenSeconds = LONG_POLL_SECONDS, redactingFetch } = options;
  const sender = createTelegramProvider(options);
  const call = callerFor({ token, fetch: fetchImpl, apiBase, redactingFetch });
  return pollingProviderFrom({ sender, call, listenSeconds });
}

function pollingProviderFrom({ sender, call, listenSeconds }: PollingParts) {
  const provider = {
    ...sender,
    capabilities: Object.freeze({ ...sender.capabilities, conversation: true }),
    listen(listening: ListenOptions): Promise<void> { return runListener({ ...listening, provider }); },
    poll: (cursor: number | undefined, signal?: AbortSignal) => pollUnlessAborted(call, { cursor, signal }, listenSeconds),
    answerCallbackQuery: (callbackQueryId: string) => answerButton(call, callbackQueryId),
    leaveChat: (chatId: number) => leaveGroup(call, chatId),
    deleteMessage: (target: DeleteTarget) => deleteMessageIn(call, target),
  };
  return provider;
}

async function answerButton(call: Caller, callbackQueryId: string): Promise<void> {
  await call("answerCallbackQuery", { callback_query_id: callbackQueryId });
}

async function leaveGroup(call: Caller, chatId: number): Promise<void> {
  await call("leaveChat", { chat_id: chatId });
}

async function deleteMessageIn(call: Caller, { chatId, messageId }: DeleteTarget): Promise<void> {
  if (messageId === null) throw new TypeError("deleteMessage: the update named no message id to delete");
  await call("deleteMessage", { chat_id: chatId, message_id: messageId });
}
