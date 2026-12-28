/**
 * Whether a pull request is over, by the state its code host gives it (HEY-543). A settled one takes no push and no review, so nothing that its files are compared with its base for can be asked of it.
 */

/**
 * True for a merged or a closed pull request. PURE.
 * @param state the pull request's state, as the code host says it, or nothing when it was not read
 */
export const isSettledPull = (state: unknown): boolean => state === "MERGED" || state === "CLOSED";
