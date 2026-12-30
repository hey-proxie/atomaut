import type { IncomingMessage, ServerResponse } from "node:http";

import type { BoardClient } from "./board-client.types.ts";

/** A request's JSON body, as a fake board reads it. */
export type Body = Readonly<Record<string, unknown>>;

/** A route's answer: its status and its JSON, as the board sends them. */
export type Answered = readonly [number, unknown];

/** A route that answers a request by its body, with the answer or a promise of it. */
export type RouteFunction = (body: Body) => Answered | Promise<Answered>;

/** A route's answer: JSON it answers with 200, a function of the body that answers `[status, json]` (or a promise of it, for a board route served as it is, A11-476). */
export type Route = RouteFunction | Readonly<Record<string, unknown>> | readonly unknown[];

/** Routes keyed by `METHOD /path`, each with the JSON it answers or a function of the request's body. A path no route names answers 404, so a tool that calls a route the test did not expect fails loudly. A route given as undefined is not served either. */
export type Routes = Readonly<Record<string, Route | undefined>>;

/** A request as the fake board received it, recorded so that a test asserts what a tool sent. */
export type Call = Readonly<{ method: string; path: string; body?: Body }>;

/** A fake board: a board client that also keeps the calls it was sent. */
export type FakeBoard = BoardClient & Readonly<{ calls: Call[] }>;

/** The request `answerOf` answers: its method, path and parsed body. */
export type RequestSpec = { method: string; path: string; body: Body };

/** The `error` field of a refusal's JSON body. */
export type ErrorField = { error?: unknown };

/** A fake board served on a local port, with the calls it received and a way to close it. */
export type ServedBoard = Readonly<{ port: number; calls: Call[]; close: () => Promise<void>; [Symbol.asyncDispose]: () => Promise<void> }>;

/** One request a served fake board received, with its raw text, the routes it answers from and the key it checks. */
export type ReceivedRequest = Readonly<{ request: IncomingMessage; response: ServerResponse; routes: Routes; key: string; calls: Call[]; text: string }>;

/** A piece of work a test runs, which answers with its result. */
export type Work<T> = () => Promise<T>;

/** A test body that is given the port of a board served for it. */
export type ServedUse<T> = (port: number) => Promise<T>;

/** The input schema of a tool, as far as its required arguments go. */
export type InputSchemaRequired = { required: string[] };
