// @ts-check
/**
 * Whether an answer holds something that is not to be kept outside the ticket it was given on.
 */
/** What a secret or a person's address looks like; the leak scan knows internal addresses and key files only. */
const SECRET_SHAPES: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:gh[pousr]_|github_pat_|sk-|xox[abprs]-|AKIA|lin_api_)[\w-]{10,}/,
  /\beyJ[\w-]{10,}\.[\w-]{10,}\./,
  /(?<![a-z])(?:password|passwd|passphrase|secret|token|api[-_ ]?key)(?![a-z])["']?\s*(?:is\s|[:=])\s*\S{6,}/i,
  /\b(?:sk|rk)_(?:live|test)_\w{10,}/,
  /\bBearer\s+[\w.~+/-]{16,}/i,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i,
  /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/,
];

/**
 * Whether `text` has the shape of a secret or a personal address, or the leak scan finds a match. A scan that cannot run counts as a match: nothing is kept unchecked.
 * The scan is loaded here and not with the module, which the board loads: an instance that starts no reviewer reads no project declaration.
 * @param text the question and the answer
 */
export async function isSensitive(text: string): Promise<boolean> {
  return SECRET_SHAPES.some((shape) => shape.test(text)) || isLeak(text);
}

async function isLeak(text: string): Promise<boolean> {
  try {
    const { leakRefusalReason } = await import("../../lib/leak-patterns.ts");
    return leakRefusalReason(text) !== null;
  } catch {
    return true;
  }
}
