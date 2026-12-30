/** How one labelled line of a brief is found and flattened to plain text. */

const MAX_QUOTED_LINE = 300;
const ELLIPSIS = "…";

export function briefText(body: string, label: string): string {
  const found = briefLinePattern(label).exec(body);
  return found === null ? "" : plainLine(found[1]);
}

/**
 * Returns the pattern of a brief line with this label. It uses `[ \t]` and not `\s`, so a bare `Ask:` never takes the next line as its text.
 * @param label the label as the brief spells it
 */
export function briefLinePattern(label: string): RegExp {
  const spelled = label.replaceAll("'", "['’]");
  return new RegExp(String.raw`^[ \t]*(?:[-*>][ \t]+)?(?:\*\*|__)?${spelled}(?:\*\*|__)?[ \t]*:[ \t]*(?:\*\*|__)?[ \t]*(\S.*)$`, "im");
}

/**
 * Returns one line, no markup that a plain-text message would show literally, and no control characters
 * @param text the text to flatten, as the brief wrote it
 */
export function plainLine(text: string): string {
  const flat = text.replaceAll(/[\p{Cc}\u{202A}-\u{202E}\u{2066}-\u{2069}]/gv, " ").replaceAll(/\*\*|__|`/g, "").replaceAll(/\s+/g, " ").trim();
  return flat.length <= MAX_QUOTED_LINE ? flat : `${flat.slice(0, MAX_QUOTED_LINE - 1)}${ELLIPSIS}`;
}
