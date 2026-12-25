/**
 * The secret is read from a file at start and appears in no output, log line or error message of this file; an empty or missing file refuses to start and names only its path.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { ListenOptions } from "node:net";
import { dirname, isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

/** The receiver listens on loopback only, with no flag to change it: the tunnel is what reaches it. */
export const LOOPBACK = "127.0.0.1";
export const MAX_BODY_BYTES = 1024 * 1024;
/** The most of an oversize body that is read, and not kept, so that its sender gets the answer. GitHub sends no more than this. */
const MAX_DISCARDED_BYTES = 25 * 1024 * 1024;
export const SEEN_LIMIT = 10_000;
export const HEARTBEAT_MS = 30_000;
/** A queue over this is renamed to `<queue>.1`, replacing the one before, so the two files together stay near twice this. */
export const MAX_QUEUE_BYTES = 16 * 1024 * 1024;
/** The event types the gate reads (design item 3). */
export const STORED_EVENTS = Object.freeze(["pull_request", "pull_request_review", "check_suite", "check_run", "workflow_run", "issues", "issue_comment", "merge_group"]);
/** The descriptor systemd hands a socket on: the first after stdin, stdout and stderr (`sd_listen_fds`). */
const HANDED_FD = 3;
/** How long a stop waits for the requests already accepted. GitHub gives up on a delivery after 10 seconds, which the drain and the next start both have to fit in. */
export const DRAIN_MS = 3_000;
const HTTP = { ok: 200, accepted: 202, badRequest: 400, unauthorized: 401, methodNotAllowed: 405, tooLarge: 413, failed: 500 };
const SIGNATURE = /^sha256=([0-9a-f]{64})$/i;
const USAGE = "node src/event-receiver.ts --port <n> --secret-file <abs path> --queue <abs path>";

export type QueueLine = { deliveryId: string; event: string; action: string | null; repo: string | null; number: number | null; sha: string | null; receivedAt: string; };
type Subject = { number: number | null; sha: string | null; };
export type Seen = { has(id: string): boolean; add(id: string): void; };
export type Reply = { status: number; body: Record<string, unknown>; log: string | null; };
export type Delivery = { headers: Record<string, string | string[] | undefined>; rawBody: Buffer | string; };
export type Ports = { secret: string; seen: Seen; append: (line: QueueLine) => void; now: () => Date; };
type Verdict = { reply: Reply } | { deliveryId: string; event: string; };

const textOrNull = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);
const numberOrNull = (value: unknown) => (typeof value === "number" && Number.isInteger(value) ? value : null);

/**
 * The pull request a check or workflow event names first, else `null`.
 * @param object the check or workflow payload
 */
const firstPullRequest = (object: any) => numberOrNull(Array.isArray(object?.pull_requests) ? object.pull_requests[0]?.number : null);

export type ServeOptions = {
  port: number; secretFile: string; queue: string;
  log?: (line: string) => void; now?: () => Date;
  /** The heartbeat's timer, injectable so a test needs no 30 seconds. Returns what stops it. */
  every?: (run: () => void, ms: number) => () => void;
  /** The environment a socket is handed in (`LISTEN_PID`, `LISTEN_FDS`), and the pid it has to name. */
  env?: NodeJS.ProcessEnv; pid?: number;
};

async function main() {
  try {
    await startReceiver(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`event-receiver: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

async function startReceiver(argv: string[]) {
  const options = parseArgs(argv);
  const started = await serve(options);
  process.once("SIGTERM", () => void drainAndExit(started.drain));
  process.stdout.write(`event-receiver: listening on http://${LOOPBACK}:${started.port}, appending to ${options.queue}\n`);
}

/**
 * Ends the process with status 0 once what it accepted is answered, or after {@link DRAIN_MS}. A socket it was handed stays open in systemd, so what arrives meanwhile waits for the next process.
 * @param drain stops accepting, and resolves when the last accepted request is answered
 */
async function drainAndExit(drain: () => Promise<void>) {
  setTimeout(() => process.exit(0), DRAIN_MS).unref();
  await drain();
  process.exit(0);
}

/**
 * `--flag value` or `--flag=value` for exactly `--port`, `--secret-file` and `--queue`; there is deliberately no `--host`.
 * @param argv the command-line arguments after the script's path
 */
export function parseArgs(argv: string[]): { port: number; secretFile: string; queue: string; } {
  const values = flagValues(argv);
  for (const name of ["port", "secret-file", "queue"]) if (!values.has(name)) throw new Error(`--${name} is required: ${USAGE}`);
  const port = Number(values.get("port"));
  if (!/^\d+$/.test(values.get("port")!) || port > 65_535) throw new Error(`--port ${values.get("port")} is not a port`);
  for (const name of ["secret-file", "queue"]) if (!isAbsolute(values.get(name)!)) throw new Error(`--${name} must be an absolute path, got ${values.get(name)}`);
  return { port, secretFile: values.get("secret-file")!, queue: values.get("queue")! };
}

function flagValues(argv: string[]): Map<string, string> {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) index += storeFlagAt(values, argv, index);
  return values;
}

/**
 * Stores the flag at `index` and returns 1 when its value was the next argument, so the loop skips that argument, else 0.
 * @param values the flags read so far
 * @param argv the command-line arguments
 * @param index where the flag is
 */
function storeFlagAt(values: Map<string, string>, argv: string[], index: number): number {
  const joined = /^--([a-z-]+)=(.*)$/.exec(argv[index]);
  const name = joined?.[1] ?? /^--([a-z-]+)$/.exec(argv[index])?.[1];
  if (name === undefined || !["port", "secret-file", "queue"].includes(name)) throw new Error(`unknown argument ${argv[index]}: ${USAGE}`);
  const value = joined ? joined[2] : argv[index + 1];
  if (value === undefined) throw new Error(`--${name} needs a value: ${USAGE}`);
  values.set(name, value);
  return joined ? 0 : 1;
}

/**
 * Starts the receiver on 127.0.0.1, on the socket it is handed where there is one. The secret is read FIRST: a start that refuses has written no heartbeat and bound no port.
 * It writes a heartbeat file at start and every 30 seconds, so a reader can tell a quiet queue from a dead receiver.
 * @param options the port, secret file and queue, with the optional log, clock and heartbeat timer
 * @throws {Error} naming the secret file's path when it is missing or empty
 */
export async function serve(options: ServeOptions): Promise<{ server: Server; port: number; stop: () => Promise<void>; drain: () => Promise<void>; }> {
  const { port, secretFile, queue, log = (line) => process.stderr.write(`${line}\n`), now = () => new Date() } = options;
  const every = options.every ?? startInterval;
  const secret = readSecret(secretFile);
  const seen = openLedger(`${queue}.seen`);
  const beat = () => writeAtomically(`${queue}.alive`, `${now().toISOString()}\n`);
  const server = createServer(deliveryListener({ secret, seen, append: (line) => appendQueueLine(queue, line), now }, log));
  await listenWhereTold(server, options);
  beat();
  const stopBeating = every(beat, HEARTBEAT_MS);
  return { server, port: boundPort(server, port), stop: () => stopServer(server, stopBeating), drain: () => drainServer(server, stopBeating) };
}

/** Makes `server` listen on the socket the process was handed, else on {@link LOOPBACK} and `port` itself. `env` and `pid` say whether one was handed; a test gives its own. */
async function listenWhereTold(server: Server, { port, env = process.env, pid = process.pid }: ServeOptions): Promise<void> {
  const handed = handedSocket(env, pid);
  await listening(server, handed === null ? { port, host: LOOPBACK } : { fd: handed });
  if (handed !== null) refuseForeignSocket(server.address(), port);
}

/**
 * The descriptor of a socket this process was handed, or null when it has to listen itself (macOS, or a start by hand). `LISTEN_PID` names whom the descriptors are for: another pid's are not ours.
 * @param env the environment
 * @param pid this process
 * @throws {Error} when more than one socket is handed, since which of them is the receiver's is not said
 */
export function handedSocket(env: NodeJS.ProcessEnv, pid: number): number | null {
  if (env.LISTEN_PID !== String(pid) || env.LISTEN_FDS === undefined || env.LISTEN_FDS === "0") return null;
  if (env.LISTEN_FDS !== "1") throw new Error(`LISTEN_FDS is ${env.LISTEN_FDS}, and the receiver takes exactly one socket`);
  return HANDED_FD;
}

/**
 * "Loopback only" holds whoever opened the socket: a handed one on another address or port is refused.
 * @param address where the handed socket listens
 * @param port the port `--port` declares
 * @throws {Error} naming both addresses
 */
export function refuseForeignSocket(address: ReturnType<Server["address"]>, port: number): void {
  if (typeof address === "object" && address?.address === LOOPBACK && address.port === port) return;
  const held = typeof address === "object" && address !== null ? `${address.address}:${address.port}` : String(address);
  throw new Error(`the handed socket listens on ${held}, not ${LOOPBACK}:${port}: refusing it`);
}

function readSecret(secretFile: string): string {
  const secret = existsSync(secretFile) ? readFileSync(secretFile, "utf8").trim() : "";
  if (secret === "") throw new Error(`secret file ${secretFile} is missing or empty: refusing to start`);
  return secret;
}

function startInterval(run: () => void, ms: number): () => void {
  const timer = setInterval(run, ms);
  timer.unref();
  return () => clearInterval(timer);
}

function appendQueueLine(queue: string, line: QueueLine) {
  mkdirSync(dirname(queue), { recursive: true });
  rotate(queue);
  appendFileSync(queue, `${JSON.stringify(line)}\n`);
}

function deliveryListener(ports: Ports, log: (line: string) => void) {
  return async (request: IncomingMessage, response: ServerResponse) => {
    try {
      respond(response, log, await decisionFor(request, ports));
    } catch (error) {
      respond(response, log, { status: HTTP.failed, body: { error: "receiver failed" }, log: `event-receiver: 500 ${error instanceof Error ? error.message : String(error)}` });
    }
  };
}

async function decisionFor(request: IncomingMessage, ports: Ports): Promise<Reply> {
  if (request.method !== "POST") return { status: HTTP.methodNotAllowed, body: { error: "POST only" }, log: null };
  const rawBody = await bodyOf(request);
  if (rawBody === null) return { status: HTTP.tooLarge, body: { error: `body over ${MAX_BODY_BYTES} bytes` }, log: `event-receiver: 413 body over ${MAX_BODY_BYTES} bytes` };
  return receiveDelivery({ headers: request.headers, rawBody }, ports);
}

function respond(response: ServerResponse, log: (line: string) => void, { status, body, log: line }: Reply) {
  if (line !== null) log(line);
  response.writeHead(status, { "content-type": "application/json", connection: "close" }).end(JSON.stringify(body));
}

function listening(server: Server, at: ListenOptions | { fd: number }): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(at, resolve);
  });
}

function boundPort(server: Server, port: number): number {
  const address = server.address();
  return typeof address === "object" && address !== null ? address.port : port;
}

/** Stops `server` accepting and its heartbeat (`stopBeating`), and resolves once every accepted connection is answered and closed: each answer says `connection: close`. */
function drainServer(server: Server, stopBeating: () => void): Promise<void> {
  return new Promise<void>((resolve) => {
    stopBeating();
    server.close(() => resolve());
  });
}

/** As {@link drainServer} of `server` and `stopBeating`, but what is still open is cut off. */
function stopServer(server: Server, stopBeating: () => void): Promise<void> {
  const closed = drainServer(server, stopBeating);
  server.closeAllConnections();
  return closed;
}

/**
 * One delivery, decided: no socket, no clock of its own, no file of its own. Order matters: the signature is checked before anything else is read from the delivery, and a refusal
 * stores nothing and marks nothing seen, so an attacker cannot burn a real delivery's id. A delivery that cannot be read is refused with a 4xx and its reason, never accepted and dropped.
 * The ledger is marked seen after the queue line is written, so a crash between the two re-delivers and the ledger dedupes the retry.
 * @param delivery the request's headers and raw body
 * @param delivery.headers the request headers
 * @param delivery.rawBody the body as received, before any parsing
 * @param ports what the decision reads and writes
 * @param ports.secret the webhook secret the signature is checked against
 * @param ports.seen the ledger of delivery ids already stored
 * @param ports.append writes one line to the queue
 * @param ports.now the clock
 */
export function receiveDelivery({ headers, rawBody }: Delivery, { secret, seen, append, now }: Ports): Reply {
  const verdict = verifyDelivery({ headers, rawBody }, secret);
  if ("reply" in verdict) return verdict.reply;
  const { deliveryId, event } = verdict;
  if (event === "ping") return { status: HTTP.ok, body: { pong: true }, log: null };
  if (!STORED_EVENTS.includes(event)) return { status: HTTP.accepted, body: { ignored: event }, log: `event-receiver: ignored ${event} (${deliveryId})` };
  if (seen.has(deliveryId)) return { status: HTTP.accepted, body: { duplicate: deliveryId }, log: null };
  return storeDelivery({ rawBody, deliveryId, event }, { seen, append, now });
}

function verifyDelivery({ headers, rawBody }: Delivery, secret: string): Verdict {
  if (Buffer.byteLength(rawBody) > MAX_BODY_BYTES) return { reply: refuse(HTTP.tooLarge, `body over ${MAX_BODY_BYTES} bytes`) };
  const signature = headerOf(headers, "x-hub-signature-256");
  if (signature === null) return { reply: refuse(HTTP.unauthorized, "no X-Hub-Signature-256 header") };
  if (!signatureMatches(secret, rawBody, signature)) return { reply: refuse(HTTP.unauthorized, "X-Hub-Signature-256 is not sha256=<hex> of this body under the secret") };
  const deliveryId = headerOf(headers, "x-github-delivery");
  if (deliveryId === null) return { reply: refuse(HTTP.badRequest, "no X-GitHub-Delivery header") };
  const event = headerOf(headers, "x-github-event");
  if (event === null) return { reply: refuse(HTTP.badRequest, "no X-GitHub-Event header") };
  return { deliveryId, event };
}

function storeDelivery({ rawBody, deliveryId, event }: { rawBody: Buffer | string; deliveryId: string; event: string; }, { seen, append, now }: Omit<Ports, "secret">): Reply {
  const parsed = parseJsonBody(rawBody);
  if (parsed.error !== undefined) return refuse(HTTP.badRequest, `body is not JSON: ${parsed.error}`);
  const payload = parsed.value;
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return refuse(HTTP.badRequest, "body is not a JSON object");
  const line: QueueLine = {
    deliveryId, event, action: textOrNull(payload.action), repo: textOrNull(payload.repository?.full_name), ...subjectOf(event, payload), receivedAt: now().toISOString(),
  };
  append(line);
  seen.add(deliveryId);
  return { status: HTTP.ok, body: { queued: deliveryId }, log: `event-receiver: queued ${event} ${deliveryId}` };
}

function parseJsonBody(rawBody: Buffer | string) {
  try {
    return { value: JSON.parse(Buffer.from(rawBody).toString("utf8")), error: undefined };
  } catch (cause) {
    return { value: undefined, error: cause instanceof Error ? cause.message : String(cause) };
  }
}

function refuse(status: number, error: string): Reply {
  return { status, body: { error }, log: `event-receiver: ${status} ${error}` };
}

/**
 * `number` and `sha` of a payload, by event type: what the event names, `null` where it names nothing.
 * @param event the event type, from the X-GitHub-Event header
 * @param payload the decoded JSON body
 */
function subjectOf(event: string, payload: any): Subject {
  switch (event) {
    case "pull_request":
    case "pull_request_review":
      return pullRequestSubject(payload);
    case "issues":
    case "issue_comment":
      return issueSubject(payload);
    default:
      return checkOrMergeSubject(event, payload);
  }
}

type Payload = Parameters<typeof subjectOf>[1];

function pullRequestSubject(payload: Payload): Subject {
  return { number: numberOrNull(payload.pull_request?.number ?? payload.number), sha: textOrNull(payload.pull_request?.head?.sha) };
}

function issueSubject(payload: Payload): Subject {
  return { number: numberOrNull(payload.issue?.number), sha: null };
}

function checkOrMergeSubject(event: string, payload: Payload): Subject {
  switch (event) {
    case "check_suite":
    case "check_run":
    case "workflow_run":
      return checkSubject(payload[event]);
    default:
      return { number: null, sha: textOrNull(payload.merge_group?.head_sha) };
  }
}

function checkSubject(object: Payload): Subject {
  return { number: firstPullRequest(object), sha: textOrNull(object?.head_sha) };
}

/**
 * `sha256=<hex>` of the raw body against the header, in constant time; a header that is not exactly that shape is wrong, not an error.
 * @param secret the webhook secret
 * @param rawBody the body exactly as received
 * @param header the X-Hub-Signature-256 header, or null when it is missing
 */
export function signatureMatches(secret: string, rawBody: Buffer | string, header: string | null): boolean {
  const match = header === null ? null : SIGNATURE.exec(header);
  if (match === null) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  return timingSafeEqual(expected, Buffer.from(match[1], "hex"));
}

function headerOf(headers: Delivery["headers"], name: string): string | null {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name) return textOrNull(Array.isArray(value) ? value[0] : value);
  }
  return null;
}

/** Sets the `queue` file aside once it has outgrown {@link MAX_QUEUE_BYTES}. Its readers finish the renamed file, which they know by its inode, before they start the new one. */
function rotate(queue: string) {
  if ((statSync(queue, { throwIfNoEntry: false })?.size ?? 0) > MAX_QUEUE_BYTES) renameSync(queue, `${queue}.1`);
}

function writeAtomically(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, text);
  renameSync(temporary, path);
}

/** The ledger: the newest `limit` ids of the file at `path`, appended to as ids arrive and rewritten whole when it outgrows the bound. */
export function openLedger(path: string, limit = SEEN_LIMIT): Seen {
  const ids = new Set(readLedger(path).slice(-limit));
  let lines = ids.size;
  return {
    has: (id) => ids.has(id),
    add(id) {
      lines = addId({ path, ids, id, lines, limit });
    },
  };
}

function readLedger(path: string): string[] {
  return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter((id) => id !== "") : [];
}

function addId({ path, ids, id, lines, limit }: { path: string; ids: Set<string>; id: string; lines: number; limit: number; }): number {
  if (ids.has(id)) return lines;
  ids.add(id);
  if (ids.size > limit) ids.delete(ids.values().next().value as string);
  return persistId({ path, ids, id, lines, limit });
}

function persistId({ path, ids, id, lines, limit }: { path: string; ids: Set<string>; id: string; lines: number; limit: number; }): number {
  if (lines < limit * 2) {
    appendId(path, id);
    return lines + 1;
  }
  writeAtomically(path, `${[...ids].join("\n")}\n`);
  return ids.size;
}

function appendId(path: string, id: string) {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${id}\n`);
}

/**
 * The body, or null for one over {@link MAX_BODY_BYTES}. The rest of such a body is read and thrown away first: an answer to a sender that is still sending closes the connection under it, and it sees a reset where the 413
 * should be. Past {@link MAX_DISCARDED_BYTES}, declared or sent, nothing more is read.
 * @param request the incoming request
 */
async function bodyOf(request: IncomingMessage): Promise<Buffer | null> {
  if (Number(request.headers["content-length"] ?? 0) > MAX_DISCARDED_BYTES) return null;
  const kept: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (!takes(kept, chunk, size)) return null;
  }
  return size > MAX_BODY_BYTES ? null : Buffer.concat(kept);
}

/** Adds `chunk` to `kept` while the body, `size` bytes with it, is within its bound, and says whether to read on. */
function takes(kept: Buffer[], chunk: Buffer, size: number): boolean {
  if (size <= MAX_BODY_BYTES) kept.push(chunk);
  return size <= MAX_DISCARDED_BYTES;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
