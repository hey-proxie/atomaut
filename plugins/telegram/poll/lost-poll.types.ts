/** A poll that got no answer, apart from a failure to handle the batch of one that did. */
export type LostPoll = Error & { isLostPoll: true };
