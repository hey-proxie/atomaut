/** The options of `greenUnheldPrs`: the required check names (`null` when the caller names none), and whether drafts are kept. */
export type GreenUnheldOptions = { required?: string[] | null; drafts?: boolean; };

/** What GitHub's review decision says about one pull request: the state's code and the reason in words. */
export type ReviewStateReading = { code: string; why: string; };
