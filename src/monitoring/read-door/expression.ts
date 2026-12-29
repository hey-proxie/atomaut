/**
 * Whether a MetricsQL expression may be asked (HEY-592). The language only reads, but its label functions (`label_replace`, `label_join`, ...) can cut a label into pieces that no pattern knows.
 * PURE.
 * @module
 */

/** A comment to the end of its line, or a quoted string with its escapes, read left to right as MetricsQL's own lexer does: a quote in a comment opens no string. */
const COMMENT_OR_STRING = /#[^\n]*|(["'`])(?:\\[\s\S]|(?!\1)[^\\])*\1/g;

/** Whether `expression`, its comments and quoted strings left out, names no label function, and holds no backslash that could spell one another way. An unclosed quote is refused. */
export function isReadableExpression(expression: string): boolean {
  const bare = expression.replaceAll(COMMENT_OR_STRING, " ");
  return !/label|\\|["'`]/i.test(bare);
}
