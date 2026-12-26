/** A JSON object, as a request body or a stored file reads as. */
export type Json = Record<string, unknown>;

/** The `Host` and `Origin` values the exposure plugin answers to besides this server's loopback: its `hosts` and `origins` for the board's address (none for a loopback-only exposure). */
export type Served = Readonly<{ hosts: readonly string[]; origins: readonly string[] }>;

/** A JSON reply: the value to send, and any headers to send with it. */
export type JsonReply = { value: unknown; headers?: Record<string, string> };

/** An answer to a request: the status to send and the value to send as JSON. */
export type JsonAnswer = Readonly<{ status: number; value: unknown }>;

/** What a recording response kept of the answer it was given: its status, its headers and the body it was ended with. */
export type RecordedAnswer = { status?: number; headers?: Record<string, string>; body?: Buffer | string };
