/**
 * Takes out of a text what would tell a build's version, model or author: the words its caller names, model ids, and the trailers a tool signs its work with.
 */
const MODEL_ID = /\b(?:(?:claude-(?:[\d.]+-)*(?:opus|sonnet|haiku|fable)|gpt-\d)(?:[\w.-]*\w)?(?:\[1m\])?|Claude (?:Opus|Sonnet|Haiku|Fable) \d+(?:\.\d+)*)/gi;
/** A line that is nothing but a signature: a line of code that only mentions one is left as it is. */
const TRAILER = /^([+\- ]?)[ \t]*(?:Co-Authored-By: [^<"'`]*<[^>]*>|\u{1F916} Generated with \[Claude Code\]\([^)]*\))[ \t]*$/gimu;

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
