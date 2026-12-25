/** The shapes `answerOrders` reads: `readPrs` and `readOpenRows` rows, reduced to what those readers touch. */
export type Labelled = { number: number; labels: { name: string }[]; state?: string; isDraft?: boolean; headRefOid?: string };

/** An answer-owed order as `answerOrders` returns it, reduced to the fields this test reads. */
export type Order = { session: string; cause: string; causeKey: string; subject: string; prompt: string };
