import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import type { Server } from "node:net";

import type { Connection, Connections } from "./connections.ts";
import type { Target } from "./connections.types.ts";
import type { LastKnown } from "./last-known.types.ts";

/** A call to pass on: its method, its path from `/api` on with any query, and its JSON body, or null. */
export type ForwardRequest = Readonly<{ method: string; path: string; body: string | null }>;

/** What the instance answered. */
export type ForwardAnswer = Readonly<{ status: number; body: string }>;

/** Send a request to an instance. */
export type Forward = (target: Target, request: ForwardRequest) => Promise<ForwardAnswer>;

/** What the instance answered, and the target that answered it. */
export type AnsweredBy = { answer: ForwardAnswer; target: Target };

/** What `proxy` is given: the call to pass on, how it is sent, and the last known answers. */
export type ProxyOptions = Readonly<{ request: ForwardRequest; forward?: Forward; lastKnown?: LastKnown }>;

/** A paired browser's call to one of its connections, with what passing it on needs. */
export type Call = Readonly<{ connections: Connections; name: string; connection: Connection; request: ForwardRequest; forward: Forward; lastKnown: LastKnown | undefined }>;

/** The response of an instance's request, handed to the reader once it has arrived. */
export type ResponseHandler = (response: IncomingMessage) => void;

/** Hands the instance's answer to the caller once it has been read. */
export type AnswerHandler = (answer: ForwardAnswer) => void;

/** Hands the reason a request failed to the caller. */
export type FailHandler = (error: unknown) => void;

/** What an answer of an instance is shaped by: its path without query, its status, the target that answered and its value. */
export type TerminalShape = { pathname: string; status: number; target: Target; value: unknown };

/** An answer of the proxy that is an error message. */
export type ErrorAnswer = { error: string };

/** An answer of the proxy that carries the last known read it fell back to. */
export type LastKnownAnswer = { lastKnown: unknown };

/** A configuration answer that carries the terminal address. */
export type TerminalConfig = { terminal: string };

/** What `servedWhile` is given: the server to close, the directory to remove when it is done, and the test to run meanwhile. */
export type ServedWhileOptions = { server: Server; directory: string | null; use: () => Promise<void> };

/** A request an instance was sent in a test: its method, its URL and its headers, and its body. */
export type SeenRequest = { method?: string; url?: string; headers: IncomingHttpHeaders; body: string };
