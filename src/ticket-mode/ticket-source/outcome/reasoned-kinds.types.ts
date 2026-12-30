/** What a `checked` file says about whether its ticket is finished, and what is left and who acts when it is not. */
export type FinishedFields = Readonly<{ finished: boolean; left?: string; who?: string; onlyAfterMerge?: boolean }>;

/** The outcome field that carries a `needs-human` escalation: the id of an item of the escalation list. */
export type EscalationField = Readonly<{ escalation?: string }>;
