/** How what a pull request's paperwork is missing reads (HEY-375). PURE, and apart from the check itself so the board loads no parser to say it. */

/** The most a miss is worded with: what it is, and the line or block to add. */
export type MissWords = Readonly<{ what: string; add: string }>;

const indented = (text: string): string => text.split("\n").map((line) => `     ${line}`).join("\n");

/**
 * One entry for each of `misses`: what is missing, then the line to add. PURE.
 * @param misses what the check found
 */
export const missEntries = (misses: readonly MissWords[]): string[] => misses.map(({ what, add }) => `${what.replaceAll("\n", "\n   ")}\n   Add:\n${indented(add)}`);

/**
 * How many pieces are missing, in words: `1 piece`, `3 pieces`. PURE.
 * @param count how many misses there are
 */
export const piecesWords = (count: number): string => `${count} piece${count === 1 ? "" : "s"}`;

/**
 * The whole list, as a worker and a person read it. PURE.
 * @param url the pull request's address
 * @param entries each miss as {@link missEntries} words it
 */
export const missList = (url: string, entries: readonly string[]): string =>
  `${url} is missing ${piecesWords(entries.length)} of paperwork:\n${entries.map((entry, at) => `${at + 1}. ${entry}`).join("\n")}`;
