import type { IncomingMessage, ServerResponse } from "node:http";

import type { Connections } from "../remote-access/connections.ts";
import type { LastKnown } from "../remote-access/last-known.types.ts";
import type { Forward } from "../remote-access/remote-proxy.types.ts";
/** What the board holds of its connections and of the instances' transport, which a call and a worker link are passed on with. */
export type Relay = Readonly<{ connections: Connections; forward: Forward | undefined; lastKnown: LastKnown | undefined }>;

/** Who a request is from, with its response: what paired it, and the request and response themselves. */
export type Exchange = Readonly<{ request: IncomingMessage; response: ServerResponse; by: "key" | "browser" }>;

export /** A connection and the worker link that is followed for it. */
type WorkerLink = Readonly<{ name: string; link: string | null }>;

export /** A call to a connection's instance: the connection and the path, with its query, the instance is asked for. */
type CallTarget = Readonly<{ name: string; path: string }>;

/** A connection's name with its link. */
export type ConnectionLink = { name: string; link: string };

/** The terminal an answer names. */
export type TerminalReply = { terminal?: unknown };

/** The pairing code an answer carries. */
export type CodeReply = { code?: unknown };

/** The body read from a call, or null when there is none. */
export type BodyRead = { body: string | null };
