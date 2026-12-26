import type { IncomingHttpHeaders, IncomingMessage, Server, ServerResponse } from "node:http";

/** The instance a call is passed on to: the port it listens on, and the key it answers to. */
export type Instance = Readonly<{ port: number; key: string }>;

/** Runs `ticket:remote-info` and returns its stdout; it rejects with its own message when there is no instance. */
export type ReadRemoteInfo = () => Promise<string>;

/** An instance's answer to a call: its status, its content type and its body. */
export type Answer = Readonly<{ status: number; contentType: string; body: Buffer }>;

/** The dev server's way in: `handle` is the middleware, and `warm` reads the instance when the dev server starts. */
export type InstanceProxy = Readonly<{ handle: (request: IncomingMessage, response: ServerResponse, next: () => void) => void; warm: () => void }>;

/** One call being passed on, and how to forget the read of the instance it used. */
export type Call = Readonly<{ req: IncomingMessage; res: ServerResponse; forget: () => void }>;

/** The inputs of passing a call on: the call itself, and how to read the instance. */
export type PassOnRequest = {
  req: IncomingMessage; res: ServerResponse; instance: () => Promise<Instance>; forget: (used: Promise<Instance>) => void;
};

/** Receives the answer of an instance once it has been read in full. */
export type AnswerDone = (answer: Answer) => void;

/** Receives the reason a call to an instance failed. */
export type CallFail = (reason?: unknown) => void;

/** The fields `ticket:remote-info` prints, before they are checked. */
export type RemoteInfoFields = { port?: unknown; key?: unknown; };

/** One call the fake instance was sent, as it recorded it. */
export type RecordedCall = { method?: string; url?: string; headers: IncomingHttpHeaders; body: string };

/** A fake instance on a free port, with the calls it has been sent. */
export type FakeInstance = { server: Server; port: number; seen: RecordedCall[] };

/** The dev server's middleware on a free port, with the proxy it mounts. */
export type DevelopmentServer = { server: Server; port: number; proxy: InstanceProxy };

/** A request a test sends to the dev server. */
export type CallRequest = { method: string; path: string; headers?: Record<string, string>; body?: string };

/** What a test's request got back: the status and the text of the answer. */
export type CallAnswer = { status: number; text: string };

/** Anything that owns a server a test must close. */
export type TrackedServer = { server: Server };
