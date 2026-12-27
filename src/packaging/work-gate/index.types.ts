/** A comment on a pull request, as the gate reads it: only its body is used here. */
/** One gate order as the reader tests take it: its cause, session, dedupe key and prompt. */
export type DecidedOrder = { cause: string; session: string; causeKey: string; prompt: string };

/** A ready row, as the partition tests name it by its number alone. */
export type NumberedRow = { number: number };

/** The prompt one gate order carries, as the reader tests check it. */
export type OrderPrompt = { prompt: string };

/** The dedupe key one gate order carries. */
export type OrderCauseKey = { causeKey: string };
