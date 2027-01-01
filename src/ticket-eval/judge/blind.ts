/**
 * Takes out of a text what would tell a build's version, model or author: the words its caller names, model ids, and the trailers a tool signs its work with.
 */
const MODEL_ID = /\b(?:claude-(?:opus|sonnet|haiku|fable)|gpt)-[\w.-]*\w(?:\[1m\])?/gi;
const TRAILER = /^([+\- ]?).*(?:Co-Authored-By:|Generated with \[?Claude Code).*$/gim;

/**
 * The `text` with nothing in it that names its maker. A word is taken out where it stands alone, so one that is part of a longer word stays. PURE.
 * @param text what the judge is to read
 * @param words the caller's names for versions, models, authors and folders
 */
export function blinded(text: string, words: readonly string[]): string {
  const longestFirst = words.filter(Boolean).toSorted((a, b) => b.length - a.length);
  let cleared = text.replaceAll(TRAILER, "$1[hidden]").replaceAll(MODEL_ID, "[hidden]");
  for (const word of longestFirst) cleared = cleared.replaceAll(new RegExp(`(?<![A-Za-z0-9])${RegExp.escape(word)}(?![A-Za-z0-9])`, "gi"), "[hidden]");
  return cleared;
}
