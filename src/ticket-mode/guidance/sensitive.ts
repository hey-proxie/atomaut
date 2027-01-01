// @ts-check
import { withoutSecretLines } from "../../monitoring/secret-text.ts";

/**
 * Whether an answer holds something that is not to be kept outside the ticket it was given on.
 */
/** A person's address, which is not to be kept either. */
const EMAIL = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/;

/**
 * Whether `text` holds a secret by the tool's one list (HEY-590) or an email address, or the leak scan finds a match. A scan that cannot run counts as a match: nothing is kept unchecked.
 * The scan is loaded here and not with the module, which the board loads: an instance that starts no reviewer reads no project declaration.
 * @param text the question and the answer
 */
export async function isSensitive(text: string): Promise<boolean> {
  return EMAIL.test(text) || withoutSecretLines(text).left > 0 || isLeak(text);
}

async function isLeak(text: string): Promise<boolean> {
  try {
    const { leakRefusalReason } = await import("../../lib/leak-patterns.ts");
    return leakRefusalReason(text) !== null;
  } catch {
    return true;
  }
}
