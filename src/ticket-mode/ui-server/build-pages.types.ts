import type { IncomingMessage } from "node:http";

/** A fixture that closes. */
export type Closable = { close(): Promise<void> };

/** The method and headers of a raw request. */
export type RawRequestOptions = { method?: string; headers?: Record<string, string> };

/** The status, headers and body of a raw answer. */
export type RawResponse = { status: number; headers: IncomingMessage["headers"]; body: string };

/** The connections an answer lists, by name. */
export type ConnectionList = { connections: { name: string }[] };

/** A path that is asked for while its build is missing. */
export type MissingBuildCase = { path: string; build: string };
