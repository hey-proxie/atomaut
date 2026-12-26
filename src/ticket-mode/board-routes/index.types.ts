/** What a board route answers: an HTTP status and the body to send with it. */
export type Answer = [number, unknown];

/** The JSON object a client sent as the body of a request. */
export type Body = Readonly<Record<string, unknown>>;
