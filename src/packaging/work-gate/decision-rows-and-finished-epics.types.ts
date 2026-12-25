/** The session and dedupe key of one decision order, as the owner tests read them. */
export type SessionAndCauseKey = { session: string; causeKey: string };

/** The session, cause, discriminator and dedupe key of one finished-epic order. */
export type FinishedEpicRoute = { session: string; cause: string; discriminator: string; causeKey: string };

/** The session, subject and prompt of one finished-epic order. */
export type FinishedEpicOrder = { session: string; subject: string; prompt: string };
