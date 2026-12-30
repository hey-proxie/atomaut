import type { KeyboardButton, PayloadParts } from "./payload.types.ts";

/** Telegram refuses `callback_data` over 64 BYTES (not characters), and refuses a keyboard of more than 100 buttons; one message needs far fewer. */
export const MAX_CALLBACK_DATA_BYTES = 64;
export const MAX_BUTTONS = 8;
export const MAX_BUTTON_LABEL = 64;

/**
 * `actions` as Telegram's inline keyboard, one button per row, or `undefined` for none: a message with no action carries no `reply_markup`.
 * A malformed action is refused whole, before any part is sent: a keyboard missing the button the chairman meant to press is a quieter wrong than none.
 * The provider draws what it is handed and decides nothing about which presses mean what: the closed vocabulary is `inbound.ts`'s, where a press is received.
 * @param actions the buttons the message asks for
 */
export function keyboardOf(actions: unknown): KeyboardButton[][] | undefined {
  const isNoActions = actions === undefined || (Array.isArray(actions) && actions.length === 0);
  if (isNoActions) return undefined;
  if (!Array.isArray(actions) || actions.length > MAX_BUTTONS) throw new RangeError(`telegram: actions must be a list of at most ${MAX_BUTTONS}`);
  return actions.map((action) => {
    const { label, data } = action ?? {};
    if (typeof label !== "string" || label === "" || label.length > MAX_BUTTON_LABEL) throw new RangeError(`telegram: an action needs a label of 1-${MAX_BUTTON_LABEL} characters`);
    if (typeof data !== "string" || data === "" || Buffer.byteLength(data, "utf8") > MAX_CALLBACK_DATA_BYTES) throw new RangeError(`telegram: an action needs data of 1-${MAX_CALLBACK_DATA_BYTES} bytes`);
    return [{ text: label, callback_data: data }];
  });
}

/**
 * Returns: `disable_notification` is present ONLY when silent: an ordinary message carries no such key; `reply_markup` ONLY with a keyboard.
 * No `parse_mode` is set: a quoted title with a stray `_` or `<` would make Telegram refuse the whole message under Markdown or HTML, and a crafted one could inject markup.
 * @param given the message's payload parts
 * @param given.chatId the chat the message goes to
 * @param given.text the part's text
 * @param given.silent whether the message is silent
 * @param given.replyTo the message this one replies to, when it does
 * @param given.keyboard the buttons under the message, when it has any
 */
export function payloadFor({ chatId, text, silent, replyTo, keyboard }: PayloadParts): Record<string, unknown> {
  const payload = { chat_id: chatId, text };
  if (silent) Object.assign(payload, { disable_notification: true });
  if (keyboard !== undefined) Object.assign(payload, { reply_markup: { inline_keyboard: keyboard } });
  if (replyTo !== undefined && Number.isSafeInteger(Number(replyTo))) {
    Object.assign(payload, { reply_parameters: { message_id: Number(replyTo), allow_sending_without_reply: true } });
  }
  return payload;
}
