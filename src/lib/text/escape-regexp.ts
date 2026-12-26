/**
 * The text with each character a regular expression reads as syntax backslashed, so it matches itself. PURE.
 * @param text the string to escape for use inside a regular expression
 */
export const escapeRegExp = (text: string): string => RegExp.escape(text);
