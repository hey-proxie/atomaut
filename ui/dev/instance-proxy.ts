import { spawn } from "node:child_process";
import { request, type IncomingMessage, type ServerResponse } from "node:http";
import type { Answer, AnswerDone, Call, CallFail, Instance, InstanceProxy, PassOnRequest, ReadRemoteInfo, RemoteInfoFields } from "./instance-proxy.types.ts";

const FORWARD_MS = 30_000;
const MS_PER_SECOND = 1000;
const BAD_GATEWAY = 502;
const UNAUTHORIZED = 401;
const LOCALHOST = "127.0.0.1";

const isPort = (port: unknown): port is number => typeof port === "number" && Number.isSafeInteger(port) && port >= 1;
const isKey = (key: unknown): key is string => typeof key === "string" && key !== "";

/**
 * Whether a request is one of the instance's: a path of `/api/`.
 * @param url the request's path and query, as the browser sent it, or undefined when there is none
 */
export const isApiCall = (url: string | undefined): boolean => url?.startsWith("/api/") === true;

/**
 * The middleware that passes `/api/*` on. The instance is read from `ticket:remote-info` when the dev server starts (`warm`), and again on a call when that
 * failed or when the instance refused the key, so starting the instance or its key later needs no restart. The dev server starts without an instance: a call
 * then answers 502 with `remote-info`'s own error. Only the read a call used is forgotten, so a call that fails late does not drop a newer read.
 * @param readRemoteInfo reads the instance's port and key, as `runRemoteInfo` does
 */
export function instanceProxy(readRemoteInfo: ReadRemoteInfo): InstanceProxy {
  let known: Promise<Instance> | null = null;
  // eslint-disable-next-line unicorn/prefer-await -- the read is kept as one shared promise that every call uses, so it is chained rather than awaited here
  const instance = (): Promise<Instance> => (known ??= readRemoteInfo().then(parseRemoteInfo));
  const forget = (used: Promise<Instance>) => { if (known === used) known = null; };
  return {
    handle: (request, response, next) => (isApiCall(request.url) ? void passOn({ req: request, res: response, instance, forget }) : next()),
    warm: () => {
      const used = instance();
      // eslint-disable-next-line unicorn/prefer-await -- warming must not wait for the read; a failed read is only forgotten here
      used.catch(() => forget(used));
    },
  };
}

async function passOn({ req, res, instance, forget }: PassOnRequest): Promise<void> {
  const used = instance();
  const call: Call = { req, res, forget: () => forget(used) };
  const target = await targetOf(used, call);
  if (target !== undefined) await forwardTo(target, call);
}

/**
 * The instance a call is passed to, or `undefined` when it cannot be reached: then the call is answered as unreachable here, and no failure of the call itself is caught.
 * @param used the instance being read
 * @param call the call that asks for it
 */
async function targetOf(used: Promise<Instance>, call: Call): Promise<Instance | undefined> {
  try {
    return await used;
  } catch (error) {
    answerUnread(call, error as Error);
    return undefined;
  }
}

function answerUnread({ res, forget }: Call, error: Error): void {
  forget();
  answerBadGateway(res, { error: `cannot reach the instance: ${error.message}` });
}

/**
 * Passes a call on to its instance. A call that failed may have reached an instance that restarted on another port, with another key, so the next call reads it again.
 * @param target the instance the call is passed on to
 * @param call the call being passed on
 */
async function forwardTo(target: Instance, call: Call): Promise<void> {
  try {
    await relay(target, call);
  } catch (error) {
    call.forget();
    answerBadGateway(call.res, { error: `cannot reach the instance at ${LOCALHOST}:${target.port}: ${(error as Error).message}. Is atomaut ticket:serve running?` });
  }
}

async function relay(target: Instance, { req, res: response, forget }: Call): Promise<void> {
  const answer = await send(target, req, await readBody(req));
  if (answer.status === UNAUTHORIZED) {
    forget();
    return answerBadGateway(response, { error: "the instance refused the key, which is read again on the next call" });
  }
  response.writeHead(answer.status, { "content-type": answer.contentType });
  response.end(answer.body);
}

function answerBadGateway(response: ServerResponse, value: unknown): void {
  response.writeHead(BAD_GATEWAY, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
}

function send(instance: Instance, incoming: IncomingMessage, body: Buffer): Promise<Answer> {
  const options = { host: LOCALHOST, port: instance.port, method: incoming.method, path: incoming.url, headers: instanceHeaders(instance, incoming.headers, body), timeout: FORWARD_MS };
  return new Promise((done, fail) => {
    const outgoing = request(options, (response) => collectAnswer(response, done, fail));
    outgoing.on("timeout", () => outgoing.destroy(new Error(`no answer within ${FORWARD_MS / MS_PER_SECOND} seconds`)));
    outgoing.on("error", fail);
    outgoing.end(body);
  });
}

function collectAnswer(response: IncomingMessage, done: AnswerDone, fail: CallFail): void {
  const chunks: Buffer[] = [];
  response.on("data", (chunk: Buffer) => { chunks.push(chunk); });
  response.on("end", () => done({ status: response.statusCode ?? BAD_GATEWAY, contentType: response.headers["content-type"] ?? "application/json", body: Buffer.concat(chunks) }));
  response.on("error", fail);
}

/**
 * The headers an instance is sent: its own host, its key, and the body's type and length. Nothing of the browser's.
 * The host is the instance's own because its DNS-rebinding guard accepts only that.
 * @param instance the instance being called: its port and key
 * @param incoming the browser's request headers, of which only the content type is used
 * @param body the request body, empty when there is none
 */
export function instanceHeaders(instance: Instance, incoming: IncomingMessage["headers"], body: Buffer): Record<string, string> {
  const contentType = incoming["content-type"];
  return {
    host: `${LOCALHOST}:${instance.port}`,
    "x-ticket-token": instance.key,
    accept: "application/json",
    ...(contentType === undefined || body.length === 0 ? {} : { "content-type": contentType, "content-length": String(body.length) }),
  };
}

function readBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => { chunks.push(chunk); });
    request.on("end", () => done(Buffer.concat(chunks)));
    request.on("error", fail);
  });
}

/**
 * The instance in `remote-info`'s stdout, `{ port, key, terminal }`. THROWS, without echoing the text (it holds the key), when it is not that.
 * @param stdout the text `ticket:remote-info` printed
 */
export function parseRemoteInfo(stdout: string): Instance {
  const info = jsonOf(stdout);
  const { port, key } = (typeof info === "object" && info !== null ? info : {}) as RemoteInfoFields;
  if (!isPort(port) || !isKey(key)) throw new Error("ticket:remote-info did not answer with a port and a key");
  return { port, key };
}

function jsonOf(stdout: string): unknown {
  try {
    return JSON.parse(stdout);
  } catch {
    throw new Error("ticket:remote-info answered with something that is not JSON");
  }
}

/**
 * Runs `node <checkout>/src/commands/ticket-mode/remote-info-cli.ts`, with the environment as it is, so `$ATOMAUT_HOST` reaches it. Its stderr is the rejection.
 * @param checkout the checkout whose `ticket:remote-info` command is run
 * @param environment the environment the command runs with, which defaults to this process's
 */
export function runRemoteInfo(checkout: string, environment: NodeJS.ProcessEnv = process.env): ReadRemoteInfo {
  return () => new Promise((done, fail) => {
    const child = spawn(process.execPath, [`${checkout}/src/commands/ticket-mode/remote-info-cli.ts`], { env: environment, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
    child.on("error", fail);
    child.on("close", (code) => (code === 0 ? done(stdout) : fail(new Error(stderr.trim() || `ticket:remote-info exited with ${code}`))));
  });
}
