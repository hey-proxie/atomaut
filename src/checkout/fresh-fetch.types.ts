import type { IncomingMessage } from "node:http";
import type { LookupFunction, Socket } from "node:net";

import type { CallClock } from "../ticks/call-phases.types.ts";

/** The `fetch` `freshFetch` is built as: the same call and answer. */
export type Fetch = typeof fetch;

/** One request of a call, and how many redirects the call has followed to reach it. */
export type Hop = { url: URL; call: RequestInit | undefined; redirects: number };

/** The outcome of one request: the finished answer, or the next request the call must make. */
export type Hopped = { done: Response } | { next: Hop };

/** What every request of one `freshFetch` is made with: its time, and how a test looks a host up. */
export type Connecting = Readonly<{ timeoutMs: number; lookup: LookupFunction | undefined }>;

/** One request's answer: its response, and its body read whole. */
export type Answer = { response: IncomingMessage; body: Buffer };

/** The inputs of a redirect: the URL it came from, the call, the status, and the location it names. */
export type RedirectInput = { url: URL; call: RequestInit | undefined; status: number; to: string };

/** The URL and the call a redirect leads to. */
export type RedirectedCall = { url: URL; call: RequestInit | undefined };

/** What arming a call needs: its signal, its time, its clock, and how it settles. */
export type ArmCallInput = { signal: AbortSignal | undefined; timeoutMs: number; clock: CallClock; resolve: (answer: Answer) => void; reject: (reason: unknown) => void };

/** The bytes and the host lookup that one request is made with. */
export type RequestOfInput = Readonly<{ bytes: Buffer | undefined; lookup: LookupFunction | undefined }>;

/** One connection the test server is given, and how many requests it has carried. */
export type CountedConnection = { requests: number };

/** A request the test server received: its method, its headers and its body. */
export type ReceivedRequest = { method?: string; headers: IncomingMessage["headers"]; body: string };

/** Answers one request of the test server with a status, a body and headers. */
export type Respond = (status: number, body: string, headers: Record<string, string>) => void;

/** What the test server does with each request: `connection` counts its requests, `socket` is its socket, and `respond` answers it. */
export type ServeAnswer = (connection: CountedConnection, socket: Socket, respond: Respond) => void;

/** The `code` Node gives the cause of a failed call, such as `ECONNRESET`. */
export type CauseCode = { code?: string };

/** Closes what a test used. */
export type Closer = () => unknown;

/** The body of a test, which is awaited. */
export type ClosingBody = () => Promise<void>;

/** The addresses a host name resolves to, as the lookup answers them. */
export type ResolvedAddresses = { address: string; family: number }[];

/** The callback a lookup is answered through, with the addresses it found. */
export type LookupAnswer = (error: null, addresses: ResolvedAddresses) => void;

/** A TCP server that takes every connection and says nothing: its port, and how to close it. */
export type SilentServer = { port: number; close: () => void };

/** Settles a call with the error it failed with. */
export type Fail = (error: unknown) => void;

/** Settles a call with the whole body of its answer. */
export type Succeed = (body: Buffer) => void;

/** The error a failed call throws: `fetch failed`, with the reason in its cause. */
export type CallFailure = Error & { cause: Error };
