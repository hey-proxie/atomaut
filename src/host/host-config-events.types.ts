
/** The parts of a `webhook` events block: the receiver fields that replace the defaults, and the other events fields. */
export type WebhookOptions = { receiver?: Record<string, unknown>; extra?: Record<string, unknown>; };
