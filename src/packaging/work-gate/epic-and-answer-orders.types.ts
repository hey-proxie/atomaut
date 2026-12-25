/** The shape of one label event or comment on a row's timeline, with its time. */
export type TimelineEvent = { event: "labeled" | "unlabeled" | "commented"; label?: string; at: string };

/** One unfiled-epic order: the session it goes to, its cause and the epic it is about. */
export type UnfiledEpicOrder = { session: string; cause: string; discriminator: string };

/** The dedupe key and the epic one epic order is keyed on. */
export type EpicKeyedOrder = { causeKey: string; discriminator: string };

/** The session, cause and dedupe key of one bare-label order. */
export type BareLabelOrder = { session: string; cause: string; causeKey: string };

/** The session, cause and prompt of one answer-owed order. */
export type AnswerOwedOrder = { session: string; cause: string; prompt: string };
