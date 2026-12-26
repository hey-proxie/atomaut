/** The effects a test makes refuse: each one that is named throws when it is sent. */
export type RefusedEffects = { comment?: boolean; order?: boolean };

/** What a test's effects have been sent: each comment, each order and each log line, in the order they were sent. */
export type SentEffects = { comment: string[]; order: string[]; log: string[] };
