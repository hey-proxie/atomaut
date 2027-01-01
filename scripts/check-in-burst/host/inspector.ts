/**
 * A second profiler session on a running Node process, through its inspector on this host's loopback: its main thread, and each worker thread through the `NodeWorker` domain.
 */
import { setTimeout as sleep } from "node:timers/promises";

import type { Asking, Connection, Evaluated, Inspection, IsWanted, Listed, Message, Post, Send, Stopped, Target, ThreadProfile, Threads, Waiting } from "./inspector.types.ts";

/** How often the profiles sample their threads, in µs. */
const SAMPLE_US = 1000;
const POLL_MS = 100;
const POLLS = 50;
const LIST_MS = 2000;
/** How long the workers have to say they are attached. */
const ATTACH_MS = 500;
/** How long one command has to be answered: a thread that ended, or is held for good, never answers. */
const POST_MS = 30_000;
/** How long after it is asked the process closes its inspector: this connection has ended by then, which the closing waits for. */
const CLOSE_AFTER_MS = 300;

/**
 * The inspector of process `pid`, opened with `SIGUSR1` when it is not open. THROWS when what listens on `port` is another process's, which is left as it was.
 */
export async function inspect(pid: number, port: number): Promise<Inspection> {
  if (await addressOn(port) === null) process.kill(pid, "SIGUSR1");
  const address = await addressWhen(port, (found) => found !== null);
  const connection = await connectMain(address as string);
  await requireProcess(connection.inspection, pid);
  return withWorkers(connection, port);
}

/** The `connection` with every worker attached. When that fails the inspector, which `port` names, is closed again. */
async function withWorkers(connection: Connection, port: number): Promise<Inspection> {
  try {
    return await attachedAll(connection);
  } catch (error) {
    await closeInspector(connection.inspection, port);
    throw error;
  }
}

async function attachedAll({ inspection, threads }: Connection): Promise<Inspection> {
  await attachWorkers(threads);
  const workers = threads.workers.values().map(({ name, post }) => ({ name, post })).toArray();
  return { ...inspection, targets: [...inspection.targets, ...workers] };
}

/** Disconnects and THROWS unless `inspection` is of process `pid`. */
async function requireProcess(inspection: Inspection, pid: number): Promise<void> {
  const found = await valueOf(inspection, "process.pid");
  if (found === pid) return;
  inspection.disconnect();
  throw new Error(`the inspector is process ${String(found)}'s, not ${pid}'s`);
}

/** Asks the process of `inspection` to close its inspector, ends the connection, and answers once nothing listens on `port`. */
export async function closeInspector(inspection: Inspection, port: number): Promise<void> {
  await valueOf(inspection, `void setTimeout(() => process.getBuiltinModule("node:inspector").close(), ${CLOSE_AFTER_MS})`);
  inspection.disconnect();
  await addressWhen(port, (found) => found === null);
}

/** Asks for the address on `port` until `isWanted` answers true of it, or gives up. */
async function addressWhen(port: number, isWanted: IsWanted): Promise<string | null> {
  let address = await addressOn(port);
  for (let polls = 0; !isWanted(address) && polls < POLLS; polls += 1) address = await addressAfterPause(port);
  if (isWanted(address)) return address;
  throw new Error(`the inspector on port ${port} did not ${address === null ? "open" : "close"}`);
}

async function addressAfterPause(port: number): Promise<string | null> {
  await sleep(POLL_MS);
  return addressOn(port);
}

/** Whether an inspector answers on `port`. */
export async function isListening(port: number): Promise<boolean> {
  return await addressOn(port) !== null;
}

/** The websocket address of the inspector on `port`, or null when nothing answers there. */
async function addressOn(port: number): Promise<string | null> {
  try {
    return await listedOn(port);
  } catch {
    return null;
  }
}

async function listedOn(port: number): Promise<string> {
  const answer = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(LIST_MS) });
  const [first] = await answer.json() as Listed[];
  return first.webSocketDebuggerUrl;
}

/** Connects to the main thread at `address`. */
async function connectMain(address: string): Promise<Connection> {
  const socket = await opened(address);
  const threads: Threads = { main: asking((text) => sent(socket, text)), workers: new Map() };
  listenTo(socket, threads);
  const targets: Target[] = [{ name: "main", post: threads.main.post }];
  return { inspection: { targets, disconnect: () => socket.close() }, threads };
}

/** Sends `text` on `socket`, and THROWS once it is closed, where `send` would say nothing. */
function sent(socket: WebSocket, text: string): void {
  if (socket.readyState !== WebSocket.OPEN) throw new Error("the inspector's connection ended");
  socket.send(text);
}

async function opened(address: string): Promise<WebSocket> {
  const socket = new WebSocket(address);
  await new Promise<void>((done, fail) => {
    socket.addEventListener("open", () => done(), { once: true });
    socket.addEventListener("error", () => fail(new Error("the inspector refused the connection")), { once: true });
  });
  return socket;
}

/** Commands numbered and matched to their replies, over `send`, each given `limitMs` to be answered. */
export function asking(send: Send, limitMs = POST_MS): Asking {
  const waiting = new Map<number, Waiting>();
  return { post: posting(waiting, send, limitMs), ...answering(waiting) };
}

/** Posts a command over `send` under a number of its own, and keeps it in `waiting` until it is answered, or fails it after `limitMs`. */
function posting(waiting: Map<number, Waiting>, send: Send, limitMs: number): Post {
  let next = 0;
  return (method, parameters = {}) => new Promise((done, fail) => {
    next += 1;
    waiting.set(next, timed({ done, fail }, method, limitMs));
    send(JSON.stringify({ id: next, method, params: parameters }));
  });
}

/** What waits on `method`, its `done` and `fail` as given, failing by itself after `limitMs`. The limit alone keeps no process running: the open connection does. */
function timed({ done, fail }: Waiting, method: string, limitMs: number): Waiting {
  const limit = setTimeout(() => fail(new Error(`${method} was not answered within ${limitMs} ms`)), limitMs).unref();
  return {
    done: (result) => { clearTimeout(limit); done(result); },
    fail: (error) => { clearTimeout(limit); fail(error); },
  };
}

/** How what is `waiting` is replied to, or dropped. */
function answering(waiting: Map<number, Waiting>): Pick<Asking, "reply" | "drop"> {
  return { reply: (message) => settle(waiting, message), drop: () => dropAll(waiting) };
}

/** Ends what of `waiting` the reply with this `id` answers, with its `result` or its `error`. */
function settle(waiting: Map<number, Waiting>, { id = 0, result, error }: Message): void {
  const one = waiting.get(id);
  waiting.delete(id);
  if (error === undefined) one?.done(result);
  else one?.fail(new Error(error.message));
}

function dropAll(waiting: Map<number, Waiting>): void {
  for (const one of waiting.values()) one.fail(new Error("the inspector's connection ended"));
}

/** Hands each message of `socket` to the thread of `threads` it is from. */
function listenTo(socket: WebSocket, threads: Threads): void {
  socket.addEventListener("message", ({ data }) => heard(threads, JSON.parse(String(data)) as Message));
  socket.addEventListener("close", () => {
    threads.main.drop();
    for (const worker of threads.workers.values()) worker.drop();
  });
}

/** One `message` of the connection: a worker of `threads` attached, a worker's own message, or the main thread's reply. */
function heard(threads: Threads, message: Message): void {
  if (message.method === "NodeWorker.attachedToWorker") return attached(threads, message);
  if (message.method === "NodeWorker.receivedMessageFromWorker") return relayed(threads, message);
  if (message.method === "NodeWorker.detachedFromWorker") return detached(threads, message);
  threads.main.reply(message);
}

/** Keeps in `workers` the one that `params` says is attached, commanded through `main`. */
function attached({ main, workers }: Threads, { params }: Message): void {
  const sessionId = params?.sessionId ?? "";
  const name = params?.workerInfo?.url.split("/").at(-1) || params?.workerInfo?.title || sessionId;
  workers.set(sessionId, { ...asking((text) => posted(main, sessionId, text)), name });
}

/** What waits on the worker, named in `params`, that ended is failed; it stays among the `workers`, whose profile then fails. */
function detached({ workers }: Threads, { params }: Message): void {
  workers.get(params?.sessionId ?? "")?.drop();
}

/** Sends `text` to the worker of `sessionId` through `main`. A worker that ended takes nothing, and what waits on it is dropped with the connection. */
function posted(main: Asking, sessionId: string, text: string): void {
  void main.post("NodeWorker.sendMessageToWorker", { sessionId, message: text }).catch(() => undefined);
}

/** A reply, in `params`, that one of the `workers` sent. */
function relayed({ workers }: Threads, { params }: Message): void {
  workers.get(params?.sessionId ?? "")?.reply(JSON.parse(params?.message ?? "{}") as Message);
}

/** Attaches every worker of the process. Each is asked through `main` and says so from its own thread, which may be after the answer to the enabling. */
async function attachWorkers({ main }: Threads): Promise<void> {
  await main.post("NodeWorker.enable", { waitForDebuggerOnStart: false });
  await sleep(ATTACH_MS);
}

/** What `expression` is in the process whose `targets` these are, asked of `main`, its first. */
async function valueOf({ targets }: Inspection, expression: string): Promise<unknown> {
  const [main] = targets;
  const { result } = await main.post("Runtime.evaluate", { expression, returnByValue: true }) as Evaluated;
  return result.value;
}

/** Starts a profile of each of the `targets`. */
export async function startProfiles({ targets }: Inspection): Promise<void> {
  await Promise.all(targets.map((target) => startProfile(target)));
}

/** Starts a profile of the thread `post` commands. */
async function startProfile({ post }: Target): Promise<void> {
  await post("Profiler.enable");
  await post("Profiler.setSamplingInterval", { interval: SAMPLE_US });
  await post("Profiler.start");
}

/** Ends the profile of each of the `targets`. */
export async function stopProfiles({ targets }: Inspection): Promise<ThreadProfile[]> {
  const profiles = await Promise.all(targets.map((target) => stopProfile(target)));
  return profiles.flat();
}

/** Ends the profile of the thread `name`, which `post` commands. A worker that has ended gives none; the main thread must. */
async function stopProfile({ name, post }: Target): Promise<ThreadProfile[]> {
  try {
    const { profile } = await post("Profiler.stop") as Stopped;
    return [{ thread: name, epochOffsetMs: epochOffsetMs(), profile }];
  } catch (error) {
    if (name === "main") throw error;
    return [];
  }
}

/** A profile's times are this host's monotonic clock, as `process.hrtime` reads it: what that is short of the time of day. */
function epochOffsetMs(): number {
  return Date.now() - Number(process.hrtime.bigint() / 1_000_000n);
}
