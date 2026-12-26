/** One routed follow-up order: the session it goes to, why, the subject it concerns, and the key it is filed under. */
export type Order = { session: string; cause: string; subject?: string; causeKey: string; };

/** A pull request as the tick reads it: loosely shaped, the fields the test sets. */
export type Pr = Record<string, unknown>;
