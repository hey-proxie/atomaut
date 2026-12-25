/** An order the work gate decided, as the tests of an ejection read it. */
export type DecidedOrder = { session: string, cause: string, prompt: string };

/** The options of the fake `gh` for an ejection: whether the merge_group runs are refused. */
export type FakeGhOptions = { runs?: "ok" | "throw" };
