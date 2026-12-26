// @ts-check

/** What a test lists a fleet job or a lease as, when it is read: a text. */
export type ReplyText = () => string;

/** The listing a test answers a lease read with: a text, now or once read. */
export type LeaseReply = () => string | Promise<string>;
