/** One order `decide` returns, as the readers' tests read it: the cause that raised it and the subject it is about. */
export type DecidedOrder = { cause: string; subject: string };

/** A row the gate withheld, as the readers' tests read it: only its number. */
export type ShelvedRow = { number: number };

/** An open pull request with the files it changes, as the shelving comparison reads it. */
export type OpenPullRequestFiles = { number: number; files: string[]; changedFiles: number };
