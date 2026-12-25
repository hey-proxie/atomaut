import type { Socket } from "node:net";

/** One line of herdr's answer or event stream, as far as it is read. */
export type Line = Readonly<{ event?: string; data?: { agent_status?: string }; result?: { panes?: { pane_id: string }[] }; error?: { code?: string; message?: string } }>;

/** An answered connection, still open. */
export type Connection = Readonly<{ socket: Socket; answer: Line }>;

/** Hears one line of herdr's stream. */
export type LineHandler = (line: Line) => void;

/** Takes hold of a connection's socket. */
export type SocketHandler = (socket: Socket) => void;

/** What is asked of the herdr at `path`, who hears its events, and who holds the connection: `opened` is told of it, and `close` ends it when the request fails. */
export type Request = Readonly<{ path: string; method: string; params: object; heard: LineHandler; opened: SocketHandler; close: SocketHandler }>;

/** How a request's promise is settled. */
export type Settle = Readonly<{ resolve: (connection: Connection) => void; reject: (error: Error) => void }>;

/** What takes a request off a connection once it is answered, or fails it. */
export type Waiting = Readonly<{ fail: (error: Error) => void; ended: () => void }>;

/** Where a connection's first answer goes: a failure, or the answer itself. */
export type ReadTo = Readonly<{ fail: (error: Error) => void; answered: LineHandler }>;
