/** What a review route answers with, as a test reads it: the text it said, or the error it gave. */
export type Said = Readonly<{ said?: string; error?: string }>;

/** What a blocked board is built from: the head its pull request is at, the head its reviewer was briefed at, the review's body, and the ticket the tracker holds after the block. */
export type BlockedBoardOptions = Readonly<{ head?: string; briefed?: string; body?: string; later?: string }>;
