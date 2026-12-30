/** A reviewer instance's delivery: the session it is for, and the text it is given. */
export type ReviewerDelivery = { session: string; prompt: string; };

/** The text a reviewer is given. */
export type PromptText = { prompt: string; };

/** A reviewer instance as its key and its pull request number name it. */
export type InstanceRef = { key: string; number: number; };
