import type { IncomingHttpHeaders, IncomingMessage, Server, ServerResponse } from "node:http";

/** Where the pages are read from, and the port the server listens on. */
export type TracePagesOptions = { root: string; port: number; };

/** The request handler of the pages server: it answers one request on its response. */
export type TracePagesHandler = (request: IncomingMessage, response: ServerResponse) => void;

/** One reply of the pages server, as the test reads it: the status, the headers and the body. */
export type Reply = { status: number, headers: IncomingHttpHeaders, body: string };

/** The port a listening server reports for itself. */
export type PortOf = { port: number; };

/** The address a listening server reports for itself. */
export type AddressOf = { address: string; };

/** The server the test starts, and the port it listens on. */
export type Listening = { server: Server; port: number; };
