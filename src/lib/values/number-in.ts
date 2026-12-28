/**
 * The number `text` is, or NaN when it holds none: `Number` alone reads an empty text as 0. PURE.
 * @param text the text of a file or a setting that holds one number
 */
export const numberIn = (text: string): number => (text.trim() === "" ? NaN : Number(text));
