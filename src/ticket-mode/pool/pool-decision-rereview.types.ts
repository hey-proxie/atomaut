/** A session's answer, given a minute into the test, to a ticket's question. */
export type TimedAnswer = Readonly<{ minute: number; key?: string; ask?: string; result?: string }>;
