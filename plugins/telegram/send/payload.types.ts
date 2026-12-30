/** One button of an inline keyboard, as Telegram takes it: its label and its callback data. */
export type KeyboardButton = { text: string; callback_data: string; };

/** The fields a message's payload is built from, for one part of it. */
export type PayloadParts = { chatId: number | string; text: string; silent: boolean; replyTo?: string; keyboard?: KeyboardButton[][]; };
