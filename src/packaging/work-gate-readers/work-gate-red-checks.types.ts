/** An order a red check sends to a session, as the gate's decision reads it. */
export type RedCheckOrder = { cause: string; session: string; };

/** The prompt of an order a red check sends to a session. */
export type RedCheckPromptOrder = { prompt: string; };

/** A pull request order for failing checks, with the key that counts its deliveries. */
export type FailingChecksOrder = { cause: string; session: string; causeKey: string; prompt: string; };

/** The cause an order names. */
export type OrderCause = { cause: string; };

/** Reads the labels a row carries now, from the code host the escalation writes to. */
export type RowLabelsReader = () => string[];
