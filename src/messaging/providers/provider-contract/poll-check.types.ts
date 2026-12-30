/** The reply from a poll, as a conformance check reads it. */
export type PollReply = { updates?: unknown; };

/** How a poll that was told to stop ended: with a reply, rejected, or not in time. */
export type PollOutcome = { value?: PollReply; rejected?: boolean; timedOut?: boolean; };
