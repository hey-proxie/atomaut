import { TelegramApiError } from "../telegram-api-error.ts";

export const CONFLICT = 409;

/**
 * Telegram answered 409: somebody else is polling this bot (or a webhook is set on it). The listener refuses to run and says so. It carries `refusal: true`, which is how the messaging
 * contract says a failure restarting cannot mend, so the core's listener exits as it did for this class.
 */
export class PollConflictError extends TelegramApiError {
  readonly refusal = true;

  /** `message`: already scrubbed */
  constructor(message: string) {
    super(message, { status: CONFLICT });
    this.name = "PollConflictError";
  }
}

/**
 * Returns what to do about a 409, which is the one failure with a remedy the operator owns.
 * @param status the HTTP status Telegram answered with
 * @param description the description Telegram gave, or a stand-in
 */
export function conflictMessage(status: number, description: string): string {
  return `telegram answered ${status} Conflict (${description}): another process is polling this bot, or a webhook is set on it. `
    + "Stop the other poller (a second `messaging:listen`, a `messaging:pair` still running, or another host using this token) and start this one again.";
}
