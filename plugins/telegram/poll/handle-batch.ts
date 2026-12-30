import type { Handled } from "../../../src/messaging/inbound.types.ts";
import type { LinePrinter } from "../index.types.ts";
import type { RawUpdate } from "../wire.types.ts";
import type { Answerer, AnswererOptions, HandlerParts, Performer, PerformerOptions, ReplyOptions, Step } from "./handle-batch.types.ts";

/**
 * One batch: every update through the core, its button answered, what the core said done. THE OFFSET IS NOT TOUCHED HERE.
 * The core writes its ledger line before it answers, so a crash after that loses one message and never repeats one.
 * @param updates the updates of one batch
 * @param given the core's handler, the button answerer and the performer
 * @param given.inbound the core's inbound handler
 * @param given.answer answers a button press
 * @param given.perform does what the core said to do
 */
export async function handleBatch(updates: unknown[], { inbound, answer, perform }: HandlerParts) {
  for (const update of updates) {
    await answer(update);
    await perform(inbound.handle(update));
  }
}

/**
 * What the core said to do, done. A failure of one step is logged and does not stop the next: a secret that could not be deleted still
 * gets its reply, and one update's failure never keeps the offset from moving past it.
 * The deletion comes first: the longer a credential sits in the chat, the longer it is there.
 * @param given the provider, the chairman, the forwarding hook and the log
 * @param given.provider the provider the actions are done through
 * @param given.chairman the chairman's user and chat
 * @param given.onForward called with each forwarded message
 * @param given.log where log lines go
 */
export function performerFor({ provider, chairman, onForward, log }: PerformerOptions): Performer {
  return async (action) => {
    const leaving = chatToLeave(action, chairman.chatId);
    if (leaving !== null) await didStepSucceed(`leaveChat ${leaving}`, () => provider.leaveChat(leaving), log);
    if (action.action === "reply") await replyTo({ provider, log, action });
    else if (action.action === "forward") await didStepSucceed("forward", () => onForward(action.accepted), log);
  };
}

async function didStepSucceed(what: string, step: Step, log: LinePrinter): Promise<boolean> {
  try {
    await step();
    return true;
  } catch (error) {
    log(`${what} failed: ${Error.isError(error) ? error.message : String(error)}`);
    return false;
  }
}

async function replyTo({ provider, log, action }: ReplyOptions): Promise<void> {
  const { deleteMessage: doomed, text } = action;
  if (doomed !== null) await didStepSucceed("deleteMessage", () => provider.deleteMessage(doomed), log);
  await didStepSucceed("reply", () => provider.send({ text }), log);
}

const GROUP_CHAT_TYPES = new Set(["group", "supergroup", "channel"]);

/**
 * Returns the chat to leave: a group, supergroup or channel that is not the chairman's.
 * @param action what the core said to do with the update
 * @param chairmanChatId the chairman's chat, which is never left
 */
function chatToLeave(action: Handled, chairmanChatId: number): number | null {
  if (action.action !== "ignore" || action.chatId === null || action.chatId === chairmanChatId) return null;
  return action.chatType !== null && GROUP_CHAT_TYPES.has(action.chatType) ? action.chatId : null;
}

/**
 * There is an update to read: every entry but `null` and `undefined`, whose fields could not be asked for.
 * @param update one entry of what Telegram answered
 */
const isRawUpdate = (update: unknown): update is RawUpdate => update !== null && update !== undefined;

/**
 * Answers the update's button press, if it carries one.
 * Every button press is answered, whoever pressed it and whatever became of it: an unanswered press leaves the chairman's button spinning.
 * The answer goes first and carries no text, so a stranger learns nothing, and what the handler does next can fail without leaving a button stuck.
 * @param given the provider, the chairman and the log
 * @param given.provider the provider that answers the press
 * @param given.log where log lines go
 */
export function answererFor({ provider, log }: AnswererOptions): Answerer {
  return async (update) => {
    const id = isRawUpdate(update) ? update.callback_query?.id : undefined;
    if (typeof id !== "string") return;
    await didStepSucceed("answerCallbackQuery", () => provider.answerCallbackQuery(id), log);
  };
}
