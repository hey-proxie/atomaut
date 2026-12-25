import type { Exposure } from "./plugins/contracts/exposure.types.ts";

/** The context a JSON reviver is given: `source`, the text a number was written as, when the runtime keeps it. */
export type JsonNumberContext = { source?: string; };

/** The answer to a request: its status, and its body as text, read on demand. */
export type Reply = { status: number, text: () => Promise<string> };

/** The request the tunnel sends to GitHub: the URL, and the method, headers and body of the call. */
export type Fetch = (url: string, init: { method: string, headers: Record<string, string>, body?: string }) => Promise<Reply>;

/** The GitHub App the tunnel acts as: its id, and the path of its private key. */
export type App = { appId: string, keyPath: string };

/** One webhook delivery as GitHub lists it: its id and GUID, its event and action, and how it went. `id` is a string: GitHub's delivery ids do not all fit a JavaScript number, and a redelivery names one exactly. */
export type Delivery = { id: string, guid: string, event: string, action: string | null, status: string, statusCode: number, deliveredAt: string, redelivery: boolean };

/** What a call to GitHub is made with: the App, its key, the clock, the fetch, and the API base when it is not GitHub's. */
export type Call = { fetch: Fetch, app: App, privateKey: string, now: number, apiBase?: string };

/** The public address of the event feed and the loopback port the receiver listens on. */
export type Mount = { publicUrl: string, port: number };

/** The tunnel's declaration from the host: the App, the public address, and where the secret file is. */
export type Declared = { app: App, publicUrl: string, secretPath: string };

/** What the command line runs with: its output, the fetch, the clock, the exposure, and the sleep. */
export type Runtime = { out: (line: string) => unknown, fetch: Fetch, now: () => number, exposure: () => Promise<Exposure>, sleep: (ms: number) => Promise<void> };

/** The options of a failure: the error it was caused by, when there is one. */
export type FailureOptions = { cause?: unknown };

/** Writes one line of output. */
export type OutLine = (line: string) => unknown;

/** Waits for the given number of milliseconds. */
export type Sleeper = (ms: number) => Promise<void>;

/** Reads the host declaration. */
export type ReadHost = () => unknown;

/** Gives the current time, in seconds. */
export type NowClock = () => number;

/** The dependencies of the command line: each one is optional, and the defaults are the real ones. */
export type TunnelDependencies = { out?: OutLine, fetch?: Fetch, now?: NowClock, exposure?: () => Promise<Exposure>, sleep?: Sleeper, readHost?: ReadHost };

/** The host declaration fields the tunnel reads. */
export type HostDeclaration = { github?: { identity?: Record<string, unknown> }, events?: { tunnel?: string, publicUrl?: string, receiver?: { secretPath: string, port: number } } };

/** The scheduler identity in the host declaration, as far as the tunnel reads it. */
export type SchedulerIdentity = { mode?: string, appId?: string, keyPath?: string };

/** The public address of the funnel and the port it serves. */
export type FunnelFacts = { publicUrl: string, port: number };

/** The dependencies of `up` and `down`: the output, the sleep, the exposure, the process environment, and the home directory. */
export type ChangeTunnelDependencies = { out: OutLine, sleep: Sleeper, exposure: Pick<Exposure, "portState" | "serve" | "unserve" | "ports" | "readiness">, env: NodeJS.ProcessEnv, home?: string };

/** The dependencies of a funnel change: the output and the exposure. */
export type ChangeFunnelDependencies = { out: OutLine, exposure: Pick<Exposure, "portState" | "serve" | "unserve" | "ports"> };

/** What a failed change reports: the exposure, the command, the path, and why. */
export type FailureOfInput = { exposure: Pick<Exposure, "ports">, command: "up" | "down", path: string, why: string };

/** The dependencies of waiting for the exposure: the output and the sleep. */
export type WaitDependencies = { out: OutLine, sleep: Sleeper };

/** How many deliveries to list, at most. */
export type RecentDeliveriesOptions = { count?: number };

/** A request to GitHub's API: its method, its path, and the JSON body when there is one. `answers` is the status that means the call was done, 200 unless said; a call answered 202 has no body worth reading. */
export type AppRequest = { method: string, path: string, body?: unknown, answers?: number };

/** The method and path of a request, without its body. */
export type RequestTarget = { method: string, path: string };

/** What one request is sent with: the fetch, the API base, the headers, and the request. */
export type SendRequestInput = { fetch: Fetch, apiBase: string, headers: Record<string, string>, request: AppRequest };

/** The inputs of signing the App's token: its id, its private key, and the time. */
export type AppJwtInput = { appId: string, privateKey: string, now: number };

/** The inputs of registering the webhook: its public address and its secret. */
export type RegisterWebhookInput = { publicUrl: string, secret: string };

/** The URL GitHub reports for the webhook it set. */
export type WebhookReply = { url: string };

/** The webhook configuration GitHub answers with, which may not carry a URL. */
export type WebhookConfigReply = { url?: unknown };

/** The inputs of the secret file: the function that makes a random secret. */
export type SecretFileOptions = { random?: () => string };

/** The inputs of reading a delivery's call: the call and the output. */
export type DeliverRecentInput = { call: Call, out: OutLine };

/** A request the recording fake answered: its URL, method, headers and body. */
export type RecordedRequest = { url: string, method: string, headers: Record<string, string>, body?: string };

/** A canned answer for the recording fake: its status, and the body it returns. */
export type ReplyStub = { status: number, body: unknown };

/** The fixture of a host home: the install and upkeep functions, the installed directory, the calls, and the output. */
export type HomeFixture = { install: (events?: unknown) => string[], upkeep: (events: unknown, provider: ProviderOf) => void, installedDir: string, calls: string[][], out: string[] };

/** The name of the provider a test's upkeep is told about. */
export type ProviderOf = () => string;

/** An exposure that stops the process: a stand-in that must never be asked. */
export type ThrowingExposure = () => never;

/** The result of a command the fake exposure runs: its status, and what it printed. */
export type CommandResult = { status: number, stdout: string, stderr: string };

/** The events of the real host declaration: the public address, and the receiver's port. */
export type RealEvents = { publicUrl: string, receiver: { port: number } };

/** The body of a test that runs with a host home: it receives the fixture. */
export type HomeBody = (home: HomeFixture) => void;
