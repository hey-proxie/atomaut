/**
 * `head8` is the head a reviewer would be reading; `key` is what the ORDER is keyed on -- the first eight characters of the PATCH id
 * (#3045), so an update-branch, a rebase or an amend, which make a new head with the same work, keep the key. It is `head8` only when
 * the patch could not be read. `all` is every full head whose patch equals the current head's, current first (`equivalentHeads`). `wait` is
 * `reviewWait`'s: `running` is a head whose checks an update-branch restarted, kept in the question because it adds no work.
 */
export type ReviewHeads = {head8: string, key: string, all: string[], wait: "settled" | "running"};

/** Which optional lines the awaiting-verdict order names. */
export type VerdictPromptOptions = { rowReviewSkill?: boolean; };
