import { appendFileSync, createReadStream, existsSync, mkdirSync } from "node:fs";
import type { IncomingMessage, Server } from "node:http";
import { createServer } from "node:http";
import { dirname } from "node:path";
import { createInterface } from "node:readline";

import { stateEntryPath } from "../host/host-config.ts";
import { messageOf } from "../lib/attempt.ts";
import { isShaped } from "../lib/shaped.ts";
import type { AnyValue, ExportContext, FailureContext, KeyValue, LogRecord, LogsExport, MadeEvent, OtelEvent, OtelExport, ReceiverArguments, ReceiverOptions, RejectedRecord, ResourceLog } from "./otel-receiver.types.ts";

/**
 * A transcript turn is attributed by the wake that opened it, so spend no wake explains belongs to no task; the exporter says per request which process spent it.
 * Only a process launched with these variables is seen, since a pane keeps the environment it started with: CLAUDE_CODE_ENABLE_TELEMETRY=1 OTEL_LOGS_EXPORTER=otlp OTEL_METRICS_EXPORTER=none OTEL_EXPORTER_OTLP_PROTOCOL=http/json OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318 OTEL_RESOURCE_ATTRIBUTES=org.role=<role>,org.pane=<pane>.
 * A payload with no role is stored as unattributed: dropping it would hide the spend, and guessing a role would put it on a task it does not belong to. A count of these is how the launcher is checked.
 */
export const UNATTRIBUTED = "unattributed";
/** OTLP/HTTP's registered port; 4317 is gRPC's. */
export const DEFAULT_PORT = 4318;
/**
 * Not authenticated: any local process can post a record, the same trust the trace store already has. Exposing a port beyond loopback would make it a different statement, so there is no flag for it.
 */
export const LOOPBACK = "127.0.0.1";
/** A batch of a few requests is a few KiB to tens of KiB; this is only the bound for a body that is not one. */
const DEFAULT_MAX_BODY_BYTES = 8 * 1024 * 1024;
const NANOS_PER_MS = 1_000_000n;
const API_REQUEST = "claude_code.api_request";
const HTTP = { ok: 200, badRequest: 400, notFound: 404, methodNotAllowed: 405, tooLarge: 413, unsupported: 415, failed: 500 };

/** The store's one default. It lives here, not in `trace.ts`, because importing that file would run the whole ingest's imports in a long-running service. */
export const defaultStore = () => stateEntryPath("trace/events.ndjson");

/** @param list an OTLP `KeyValue[]` */
const attributesOf = (list: unknown): Record<string, unknown> => Object.fromEntries(pairsOf(list).map((pair) => [pair?.key, anyValue(pair?.value)]));

const pairsOf = (list: unknown): (KeyValue | null)[] => (Array.isArray(list) ? list : []);

/**
 * An OTLP `AnyValue` as a JS value; `undefined` for a kind this reader does not use (arrays, maps).
 * OTLP/JSON writes an int64 as a string, so it is converted to a number.
 * @param value the `AnyValue` object as the exporter sent it
 */
function anyValue(value: unknown) {
  if (!isShaped<AnyValue>(value)) return undefined;
  if (value.stringValue !== undefined) return value.stringValue;
  if (value.intValue !== undefined) return Number(value.intValue);
  return value.doubleValue ?? value.boolValue;
}

/**
 * A finite number or `null`, never 0 for an absent field: a request that reports no `cost_usd` is unknown, not free.
 * @param value the attribute value as the exporter sent it
 */
const numberOrNull = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const textOrNull = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);

/** Why a request was refused: the HTTP status and what to tell the exporter's operator. */
class RefusalError extends Error {
  override name = "RefusalError";
  status: number;
  constructor(status: number, message: string, options?: ErrorOptions) {
    super(message, options);
    this.status = status;
  }
}

export async function main() {
  const { port, store } = parseArguments(process.argv.slice(2));
  const server = await createReceiver({ storePath: store });
  server.listen(port, LOOPBACK, () => process.stdout.write(`otel-receiver: listening on http://${LOOPBACK}:${port}/v1/logs, appending to ${store}\n`));
}

/**
 * An unknown flag is refused, not ignored: there is deliberately no `--host`, so `--host=0.0.0.0` must not look accepted.
 * @param argv the command-line arguments after the script's own path
 */
export function parseArguments(argv: string[]): ReceiverArguments {
  const flags = new Map(argv.map((argument) => [argument, /^--(port|store)=(.*)$/.exec(argument)]).map(([argument, match]) => {
    if (match === null) throw new Error(`unknown argument ${argument}: node src/trace/otel-receiver.ts [--port=<n>] [--store=<path>]`);
    return [match[1], match[2]];
  }));
  const port = flags.has("port") ? Number(flags.get("port")) : DEFAULT_PORT;
  if (!Number.isSafeInteger(port) || port < 0 || port > 65_535) throw new Error(`--port=${flags.get("port")} is not a port`);
  return { port, store: flags.get("store") ?? defaultStore() };
}

/**
 * The receiver: an HTTP server (not yet listening) and the ids it already holds. Its `record` appends what the store has not got, as ONE write, and is synchronous so two requests never interleave.
 * A write that threw must leave the retry able to store it, so the ids are remembered after the write.
 * @param options the store file, the log sink and the body size bound
 * @param options.storePath the trace store file to append to
 * @param options.log writes one line of receiver output, to stderr by default
 * @param options.maxBodyBytes the largest request body accepted, in bytes
 */
export async function createReceiver({ storePath, log = (line) => process.stderr.write(`${line}\n`), maxBodyBytes = DEFAULT_MAX_BODY_BYTES }: ReceiverOptions): Promise<Server> {
  const seen = await loadSeenIds(storePath);
  const append = (events: OtelEvent[]): number => appendFreshEvents(storePath, seen, events);
  return createServer(async (request, response) => {
    const reply = (status: number, body: object) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    try {
      reply(HTTP.ok, await acceptExport(request, { append, log, maxBodyBytes }));
    } catch (error) {
      replyFailure(error, { reply, log });
    }
  });
}

function appendFreshEvents(storePath: string, seen: Set<string>, events: OtelEvent[]): number {
  const fresh = new Map(events.filter((event) => !seen.has(event.id)).map((event) => [event.id, event])).values().toArray();
  if (fresh.length === 0) return 0;
  mkdirSync(dirname(storePath), { recursive: true });
  appendFileSync(storePath, fresh.map((event) => `${JSON.stringify(event)}\n`).join(""));
  for (const event of fresh) seen.add(event.id);
  return fresh.length;
}

async function acceptExport(request: IncomingMessage, { append, log, maxBodyBytes }: ExportContext): Promise<object> {
  checkRequest(request);
  const { events, rejected } = parseExport(await bodyOf(request, maxBodyBytes));
  const added = append(events);
  for (const reason of rejected) log(`otel-receiver: rejected ${reason}`);
  log(`otel-receiver: ${events.length} api_request, ${added} new, ${rejected.length} rejected`);
  return rejected.length === 0 ? {} : { partialSuccess: { rejectedLogRecords: rejected.length, errorMessage: rejected.join("; ") } };
}

function replyFailure(error: unknown, { reply, log }: FailureContext) {
  const status = error instanceof RefusalError ? error.status : HTTP.failed;
  log(`otel-receiver: ${status} ${messageOf(error)}`);
  reply(status, { error: messageOf(error) });
}

function parseExport(text: string): ReturnType<typeof eventsOfOtlpLogs> {
  const payload = jsonOfBody(text);
  try {
    return eventsOfOtlpLogs(payload);
  } catch (error) {
    throw new RefusalError(HTTP.badRequest, messageOf(error));
  }
}

function jsonOfBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new RefusalError(HTTP.badRequest, `body is not JSON: ${messageOf(error)}`);
  }
}

/**
 * The `api_request` events of one OTLP/JSON logs export (`ExportLogsServiceRequest`). Every other event Claude Code exports (a hook, a plugin, a prompt) is not this store's and is skipped.
 * @param payload the parsed export body
 * @throws {TypeError} when the body is not an OTLP logs export at all
 */
export function eventsOfOtlpLogs(payload: unknown): OtelExport {
  if (!isLogsExport(payload)) throw new TypeError("not an OTLP logs export: no resourceLogs array");
  const sorted: OtelExport = { events: [], rejected: [] };
  for (const resourceLog of payload.resourceLogs) {
    for (const record of apiRequestsOf(resourceLog)) sortMade(eventOf(record, attributesOf(resourceLog?.resource?.attributes)), sorted);
  }
  return sorted;
}

const isLogsExport = (payload: unknown): payload is LogsExport => isShaped<LogsExport>(payload) && Array.isArray(payload.resourceLogs);

function sortMade(made: MadeEvent | RejectedRecord, sorted: OtelExport): void {
  if ("event" in made) sorted.events.push(made.event);
  else sorted.rejected.push(made.rejected);
}

function apiRequestsOf(resourceLog: ResourceLog): LogRecord[] {
  const records = (resourceLog?.scopeLogs ?? []).flatMap((scope) => scope?.logRecords ?? []);
  return records.filter((one) => one?.body?.stringValue === API_REQUEST);
}

/**
 * One `api_request` log record as a store event, or the reason it cannot be one. The record's own attributes win over the resource's (the exporter writes `org.role` on both).
 * The id is made of the request, not of the arrival, so an exporter's retry or the same payload twice is one record.
 * @param record one OTLP log record
 * @param resource the export's resource attributes
 */
function eventOf(record: LogRecord, resource: Record<string, unknown>): MadeEvent | RejectedRecord {
  const attributes = { ...resource, ...attributesOf(record.attributes) };
  const requestId = textOrNull(attributes.request_id);
  if (requestId === null) return { rejected: "api_request with no request_id" };
  const at = timeOf(record, attributes);
  if (at === null) return { rejected: `api_request ${requestId} with no time` };
  return { event: apiRequestEventOf(requestId, at, attributes) };
}

function apiRequestEventOf(requestId: string, at: number, attributes: Record<string, unknown>): OtelEvent {
  const role = textOrNull(attributes["org.role"]) ?? UNATTRIBUTED;
  return {
    id: `otel:${requestId}`, kind: "api_request", source: "otel", at, session: role, role, pane: textOrNull(attributes["org.pane"]),
    row: null, pr: null, repo: null, cause: null, causeKey: null, wakeId: null,
    requestId, promptId: textOrNull(attributes["prompt.id"]), sessionId: textOrNull(attributes["session.id"]), model: textOrNull(attributes.model),
    usage: { input: numberOrNull(attributes.input_tokens), output: numberOrNull(attributes.output_tokens), cacheRead: numberOrNull(attributes.cache_read_tokens), cacheCreation: numberOrNull(attributes.cache_creation_tokens) },
    clientCostUsd: numberOrNull(attributes.cost_usd), durationMs: numberOrNull(attributes.duration_ms), effort: textOrNull(attributes.effort),
    querySource: textOrNull(attributes.query_source),
  };
}

/**
 * @param record one OTLP log record
 * @param attributes the merged attributes, where the record's win over the resource's
 * @returns epoch ms
 */
function timeOf(record: LogRecord, attributes: Record<string, unknown>): number | null {
  const stamped = Date.parse(String(attributes["event.timestamp"] ?? ""));
  if (Number.isFinite(stamped)) return stamped;
  return /^\d+$/.test(String(record?.timeUnixNano ?? "")) ? Number(BigInt(record.timeUnixNano ?? "") / NANOS_PER_MS) : null;
}

/**
 * The ids of the `source: "otel"` lines already in a store file: a stream, not a parse of the file. A missing file holds none.
 * The file is hundreds of megabytes and openStore parses every line of it, so the receiver streams it once for its own ids. The transcript ingest appends with O_APPEND, so two writers never interleave inside a line.
 * @param path the store file to read
 */
export async function loadSeenIds(path: string): Promise<Set<string>> {
  const seen = new Set<string>();
  if (!existsSync(path)) return seen;
  const lines = createInterface({ input: createReadStream(path, "utf8"), crlfDelay: Infinity });
  for await (const line of lines) {
    if (line.includes('"source":"otel"')) seen.add(JSON.parse(line).id);
  }
  return seen;
}

async function bodyOf(request: IncomingMessage, limit: number): Promise<string> {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size = sizeWithin(size + chunk.length, limit);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function sizeWithin(size: number, limit: number): number {
  if (size > limit) throw new RefusalError(HTTP.tooLarge, `body over ${limit} bytes`);
  return size;
}

/**
 * Protobuf would need a schema this tool does not otherwise carry, so a protobuf body is refused with 415, never accepted and dropped. An OTLP client does not retry a 4xx, and a 200 for a body nobody read is the silent loss this exists to end.
 * @param request the incoming HTTP request to check
 */
function checkRequest(request: IncomingMessage) {
  if (request.url !== "/v1/logs") throw new RefusalError(HTTP.notFound, "only POST /v1/logs is received (set OTEL_METRICS_EXPORTER=none)");
  if (request.method !== "POST") throw new RefusalError(HTTP.methodNotAllowed, "POST only");
  const type = String(request.headers["content-type"] ?? "");
  if (!/^application\/json\b/i.test(type)) throw new RefusalError(HTTP.unsupported, `content-type "${type}" is not application/json: set OTEL_EXPORTER_OTLP_PROTOCOL=http/json`);
  const encoding = String(request.headers["content-encoding"] ?? "identity");
  if (encoding !== "identity") throw new RefusalError(HTTP.unsupported, `content-encoding "${encoding}" is not read: send the body uncompressed`);
}
