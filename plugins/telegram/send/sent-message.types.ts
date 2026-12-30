/** An edit of a sent message: its reference, the new text, and the audience it is in. */
export type EditRequest = { messageRef: string; text: string; audience?: string; };

/** A pin of a sent message: its reference and the audience it is in. */
export type PinRequest = { messageRef: string; audience?: string; };

/** An edit's outcome: the message reference, and whether the text was already that. */
export type EditOutcome = { messageRef: string; unchanged: boolean; };

/** A pin's outcome: the message reference that was pinned. */
export type PinOutcome = { messageRef: string; };
