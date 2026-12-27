/** An answer order for a closed row, as the assertions read it: its session, its cause and its prompt. */
export type AnswerOrder = { session: string; cause: string; prompt: string };

/** An order seen only by its prompt. */
export type PromptedOrder = { prompt: string };

/** The rows reader of the host fake, which the refusal test replaces with a read that answers nothing useful. */
export type RowsWithClosedRead = { closedRowsCarryingLabels: unknown };

/** An answer order seen only by its dedupe key. */
export type OrderKey = { causeKey: string };
