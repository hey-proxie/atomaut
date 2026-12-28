// @ts-check

/**
 * A line as it is compared: a backslash before a quote or a backtick is dropped, typographic double quotes, straight double quotes and backticks are removed, typographic single quotes become `'`, and each run of white space
 * is one space. A ticket line with inner quotes or backticks, and a plan's copy of it in any of those spellings, are therefore the same line. A record keeps the words as written; only the comparison is normalised. PURE.
 * @param text the line as the run or the plan writes it
 */
export const lineKey = (text: string): string => text.replaceAll(/\\(["`])/g, "$1").replaceAll(/[\u{201C}\u{201D}\u{201E}"`]/gu, "").replaceAll(/[\u{2018}\u{2019}]/gu, "'").replaceAll(/\s+/g, " ").trim();
