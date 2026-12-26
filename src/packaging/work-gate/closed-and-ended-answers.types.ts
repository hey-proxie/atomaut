/** An answer order for a closed row, as the assertions read it: its session, its cause and its prompt. */
export type AnswerOrder = { session: string; cause: string; prompt: string };

/** An order seen only by its prompt. */
export type PromptedOrder = { prompt: string };

/** One order's cause and the session it is delivered to. */
export type CauseAndSession = { cause: string; session: string };

/** One order's session and the subject it is about. */
export type SessionAndSubject = { session: string; subject: string };

/** The rows reader of the host fake, which the refusal test replaces with a read that answers nothing useful. */
export type RowsWithClosedRead = { closedRowsCarryingLabels: unknown };

/** The session, cause and dedupe key of an answer order for a pull request or a row. */
export type CauseSessionKey = { cause: string; session: string; causeKey: string };

/** An answer order seen only by its dedupe key. */
export type OrderKey = { causeKey: string };

/** An answer order's cause and dedupe key. */
export type CauseAndKey = { cause: string; causeKey: string };

/** One scenario for the pull-request owner checks: the pull request, the live workspaces, the ended sessions and the open rows. */
export type EndingsScenario = { pr: object; live: string[] | null; ended: Record<string, number> | Error; rows?: unknown[] };
