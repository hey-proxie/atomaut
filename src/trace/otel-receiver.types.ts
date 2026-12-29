import type { Server } from "http";

/**
 * One `api_request` the exporter sent, as the store keeps it.
 * No row or pull request is derived: the role is what the exporter knows, and joining it to a row is a reader's job.
 * No cost is recomputed: `clientCostUsd` is Claude Code's own estimate, kept apart from `PRICES` so the two can be compared, not merged.
 * `usage.cacheCreation` is unsplit, because OTLP carries no 5-minute and 1-hour split and the store's `Tokens` shape cannot be filled without guessing one.
 */
export type OtelEvent = {
  id: string; kind: "api_request"; source: "otel"; at: number; session: string; role: string; pane: string | null; row: null; pr: null; repo: null; cause: null; causeKey: null;
  wakeId: null; requestId: string; promptId: string | null; sessionId: string | null; model: string | null;
  usage: OtelUsage;
  clientCostUsd: number | null; durationMs: number | null; effort: string | null;
  /** The subsystem that issued the request (`repl_main_thread`, `compact`, a subagent's name): what tells a compaction's summary call, which no transcript turn holds, from a turn (agent-org#478). */
  querySource: string | null;
};

/** The tokens of one request, each `null` when the exporter did not send it. */
export type OtelUsage = { input: number | null; output: number | null; cacheRead: number | null; cacheCreation: number | null };

/** An OTLP `AnyValue`: one field says the kind. */
export type AnyValue = { stringValue?: string; intValue?: number | string; doubleValue?: number; boolValue?: boolean };

/** An OTLP `KeyValue`. */
export type KeyValue = { key: string; value?: unknown };

/** One OTLP log record, as far as the receiver reads it. */
export type LogRecord = { body?: { stringValue?: string }; attributes?: unknown; timeUnixNano?: number | string };

/** One scope's log records. */
export type ScopeLogs = { logRecords?: LogRecord[] };

/** One resource's logs. */
export type ResourceLog = { resource?: { attributes?: unknown }; scopeLogs?: ScopeLogs[] };

/** An OTLP logs export. */
export type LogsExport = { resourceLogs: ResourceLog[] };

/** The events of one export, and the reason each record that was not one was refused. */
export type OtelExport = { events: OtelEvent[]; rejected: string[] };

/** One record that is an event. */
export type MadeEvent = { event: OtelEvent };

/** One record that is not an event, and why. */
export type RejectedRecord = { rejected: string };

/** The options of the receiver: the store file, the log sink and the body size bound. */
export type ReceiverOptions = { storePath: string; log?: (line: string) => void; maxBodyBytes?: number };

/** The parsed command line of the receiver. */
export type ReceiverArguments = { port: number; store: string };

/** The append and the log of one export, and the largest body accepted. */
export type ExportContext = { append: (events: OtelEvent[]) => number; log: (line: string) => void; maxBodyBytes: number };

/** How a reply is sent: a status and a body. */
export type ReplyFunction = (status: number, body: object) => unknown;

/** The reply and the log of a failed request. */
export type FailureContext = { reply: ReplyFunction; log: (line: string) => void };

/** One attribute of an export the tests build: a key and a value of any of the kinds the exporter sends. */
export type FixturePair = { key: string; value: { stringValue?: string; intValue?: number; doubleValue?: number; boolValue?: boolean } };

/** A function that gives the new attribute pairs of a list of them. */
export type PairChange = (list: FixturePair[]) => FixturePair[];

/** One log record of an export the tests build. */
export type FixtureRecord = { timeUnixNano: string; observedTimeUnixNano: string; body: { stringValue: string }; attributes: FixturePair[]; droppedAttributesCount: number };

/** One resource of an export the tests build, with its scopes and their log records. */
export type FixtureResourceLog = { resource: { attributes: FixturePair[]; droppedAttributesCount: number }; scopeLogs: { scope: { name: string; version: string }; logRecords: FixtureRecord[] }[] };

/** An export the tests build: the resource logs of one `ExportLogsServiceRequest`. */
export type FixturePayload = { resourceLogs: FixtureResourceLog[] };

/** Options of one request the tests post to the receiver. */
export type PostOptions = { path?: string; headers?: Record<string, string>; method?: string };

/** The test's helper that posts one body to the receiver. */
export type PostFunction = (payload: unknown, options?: PostOptions) => Promise<Response>;

/** What a test's steps are given: the post helper, the store file, the log lines and the server. */
export type ReceiverSteps = { post: PostFunction; storePath: string; logged: string[]; server: Server };

/** The steps of one test around a receiver. */
export type ReceiverBody = (steps: ReceiverSteps) => Promise<void>;
