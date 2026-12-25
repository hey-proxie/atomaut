import type { IncomingMessage, ServerResponse } from "node:http";

/** The handler of a test server: given the port it listens on, it answers each request. */
export type FixtureHandle = (port: number) => (request: IncomingMessage, response: ServerResponse) => Promise<void>;
