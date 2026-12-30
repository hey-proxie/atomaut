import type { Answered, ReplyFields } from "../answers.types.ts";

/**
 * The answer a press gets back: what it says, the request it is about, and the message whose keyboard is taken off, if any.
 * @param fields the press's `accepted` value, the reason, the request, the text, and `clearKeyboard`
 */
export function reply(fields: ReplyFields): Answered {
  const { accepted, reason, request, text, clearKeyboard = null } = fields;
  return { action: "reply", reason, request, text, chatId: accepted.chatId, callbackQueryId: accepted.kind === "button" ? accepted.callbackQueryId : null, clearKeyboard };
}
