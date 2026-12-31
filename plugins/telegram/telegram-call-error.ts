import { TelegramApiError } from "./telegram-api-error.ts";

/** A call Telegram failed for any reason but a poll conflict. */
export class TelegramCallError extends TelegramApiError {
  override name = "TelegramCallError";
}
