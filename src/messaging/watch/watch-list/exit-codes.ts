/** What the command's exit status says, and the error that means it could not start. */
import { MessagingConfigRefusalError } from "../../config/refusal.ts";

/**
 * The exit codes: 0 done (or already so), 2 refused (usage, config, a ref or a thing that cannot be used; nothing was written), 1 an unexpected failure. As `chairman:record`'s.
 */
export const EXIT = Object.freeze({ ok: 0, failed: 1, refused: 2 });

/** Thrown for a command that cannot start (usage, config, no account): none of those mends itself by retrying. */
export class RefusalError extends Error {
  override name = "RefusalError";
}

export function exitCodeFor(error: Error): number {
  const isUsage = (error as NodeJS.ErrnoException).code?.startsWith?.("ERR_PARSE_ARGS") === true;
  return isUsage || error instanceof RefusalError || error instanceof MessagingConfigRefusalError ? EXIT.refused : EXIT.failed;
}
