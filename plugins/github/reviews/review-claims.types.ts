/** One `exec` call a test recorded while the code host read or wrote a review claim: its arguments and the environment it was given. */
export type ClaimCall = { args: readonly string[]; env: unknown };
