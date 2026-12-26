/** An order the respawn gate gives a session: the cause, the key it is filed under, and the prompt it is sent. */
export type Order = { session: string; cause: string; subject?: string; causeKey: string; prompt: string; };

/** A pull request as the respawn test builds it: any fields, by name. */
export type Pr = Record<string, unknown>;
