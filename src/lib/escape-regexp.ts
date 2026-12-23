// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- escapes text for a regular expression; nothing here reaches `gh`, `herdr` or `git`

/**
 * The text with each character a regular expression reads as syntax backslashed, so it matches itself. PURE.
 * @param text the string to escape for use inside a regular expression
 */
export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
