import type { Server } from "node:http";

/** A `fetch` that a client calls the board through, which a test may replace. */
export type BoardFetch = (url: string, init: RequestInit) => Promise<Response>;

/** How long a call may take, when it is not `CALL_MS`: the doctor's read waits for the doctor, which takes minutes (A11-504), and a review's write for a reviewer to start (HEY-5). */
export type CallOptions = Readonly<{
  timeoutMs?: number;
  /** A write the board answers in time (HEY-272): it may answer "not yet", which is thrown as {@link BoardPendingError}, and finish it itself. */
  accepts?: boolean;
}>;

/** What the tools ask of the board: a read, and a write with a JSON body. Each answers the route's JSON, or throws {@link BoardRefusalError} or {@link BoardUnreachableError}. */
export type BoardClient = Readonly<{
  read(path: string, options?: CallOptions): Promise<unknown>;
  send(path: string, body: Readonly<Record<string, unknown>>, options?: CallOptions): Promise<unknown>;
}>;

/** Which of this machine's services a client calls, in the words its unreachable sentence uses: what it is, and the command that runs it. */
export type Service = Readonly<{ what: string; command: string }>;

/** How a client calls: through `request` (fetch, or a test's), to `service` (the board's API unless named). */
export type ClientOptions = Readonly<{ request?: BoardFetch; service?: Service }>;

/** The clients this machine's instance is called through, each with the same key: its board's API, and its page (A11-480). */
export type BoardClients = Readonly<{ board: BoardClient; page: BoardClient }>;

/** What one call to the board is: where it goes, with which key and fetch, and to which service it is. */
export type CallSpec = Readonly<{ base: string; key: string; request: BoardFetch; service: Service; method: "GET" | "POST"; path: string; body?: Readonly<Record<string, unknown>>; options: CallOptions }>;

/** One call that may get no response: whom it is to, how to ask whether that runs, and how long it is given. */
export type Unanswered = Readonly<{ service: Service; base: string; running: () => Promise<unknown>; method: "GET" | "POST"; timeoutMs: number }>;

/** The board's answer to a write it has not finished: the sentence it says while it works. */
export type NotYetAnswer = Readonly<{ notYet: string }>;

/** The record of a write that was answered "not yet" and has since ended, when the answer carries one. */
export type AcceptedMark = Readonly<{ accepted?: { at: number; finishedAt: number } }>;

/** The `error` field of a JSON body, which a failed call carries. */
export type ErrorBody = { error?: unknown };

/** An error that may carry the code of the failure underneath it. */
export type ErrorWithCause = { cause?: { code?: string } };

/** The one attempt at a call: it gives the response, or throws when none came. */
export type SendOnce = () => Promise<Response>;

/** The options a test's fake `fetch` is given: the signal that aborts a call that is given up. */
export type AbortableInit = Readonly<{ signal: AbortSignal }>;

/** A stand-in board server, with the port it listens on. */
export type SlowServer = Readonly<{ port: number; server: Server }>;
