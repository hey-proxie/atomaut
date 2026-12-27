import type { TelegramApiErrorOptions } from "./telegram-api-error.types.ts";

/** Telegram refused a call, or answered one in a shape the provider cannot read: what every such failure is caught as. `status` is the HTTP status, when there was one. */
export abstract class TelegramApiError extends Error {
  declare status?: number;
  /** `message` is already scrubbed; `status` is the HTTP status Telegram answered with, when there was one. */
  constructor(message: string, { status }: TelegramApiErrorOptions = {}) {
    super(message);
    this.name = "TelegramApiError";
    this.status = status;
  }
}
