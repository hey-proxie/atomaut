/** A wait for a question on the screen: how long it has waited, and what it expects. */
export type KeepWaiting = { waited: number; expected: string };

/** A question the flow asks and the keys that answer it. */
export type AskedQuestion = { question: string; keys: readonly string[] };
