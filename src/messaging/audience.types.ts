/** A policy's audience, when it names one. */
export type AudiencePolicy = { audience?: string };

/** The options of a plan: whether the request is resolved. */
export type PlanOptions = { resolved?: boolean };

/** The text of a message a test sends, without an audience. */
export type OutgoingText = { text: string };
