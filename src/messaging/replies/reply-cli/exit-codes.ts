/** What the command's exit status says. */
import { MessagingConfigRefusalError } from "../../config/refusal.ts";
import { SecretFileRefusalError } from "../../providers/secret.ts";

/** Refused is what a retry cannot mend. */
export const EXIT = Object.freeze({ ok: 0, failed: 1, refused: 2 });

/**
 * The exit code: a refusal that retrying cannot mend (usage, config, secrets) is `refused`, anything else `failed`
 * @param error the failure to classify
 */
export function exitCodeFor(error: Error): number {
  const isUsage = (error as NodeJS.ErrnoException).code?.startsWith?.("ERR_PARSE_ARGS") === true;
  return isUsage || error instanceof MessagingConfigRefusalError || error instanceof SecretFileRefusalError ? EXIT.refused : EXIT.failed;
}
