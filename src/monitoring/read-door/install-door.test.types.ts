/** Whether the stand-in refuses a command, given its words. */
export type Refusal = (words: string) => boolean;

/** What a test's store is made with: whether it has a tunnel, and what its stand-in refuses. */
export type StoreOptions = { tunnel?: boolean; refused?: Refusal };
