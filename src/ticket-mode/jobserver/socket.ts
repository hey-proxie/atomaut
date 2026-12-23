// @ts-check
/**
 * The jobserver's Unix socket at `<stateDir>/jobserver.sock`, mode 0600 (HEY-143), with the ops `budget`, `acquire`, `share`, `release` and `heartbeat`.
 *
 * A SOCKET AND NOT THE HTTP API, because a run never holds the person's board key, and because a lease then ends when its holder's connection closes, as a token of `make`'s jobserver does.
 */
import { chmodSync, rmSync } from "node:fs";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import { attempt, messageOf } from "../../lib/attempt.ts";
import type { Ask, Desk, Pending, ShareAsk } from "./desk.ts";
import { type Message, readLines, sendLine } from "./lines.ts";

/** The socket of the instance whose state is at `stateDir`. */
export const jobserverSocket = (stateDir: string): string => join(stateDir, "jobserver.sock");

/** The longest name of a command or of its scope. */
const NAME_LIMIT = 200;

const UNKNOWN_REQUEST = "a request is one JSON object a line, with an op of budget, acquire, share, release or heartbeat";

export type JobserverSocket = Readonly<{ listener: Server; close: () => Promise<void> }>;

/**
 * Serve `desk` on the socket at `path`, over one a stopped instance left there, telling `onError` of an error of the listening socket, such as a connection it cannot accept. REJECTS when it cannot listen there, or when
 * another jobserver answers on it.
 */
export async function serveJobserver(path: string, desk: Desk, onError: (err: Error) => void = () => {}): Promise<JobserverSocket> {
  if (await isServed(path)) throw new Error(`a jobserver already answers on ${path}`);
  rmSync(path, { force: true });
  const open = new Set<Socket>();
  const server = createServer((socket) => serveConnection(desk, tracked(socket, open)));
  await listening(server, path);
  server.on("error", onError);
  chmodSync(path, 0o600);
  return { listener: server, close: () => closing(server, open) };
}

/** `socket`, kept among the `open` ones until it closes. */
function tracked(socket: Socket, open: Set<Socket>): Socket {
  open.add(socket);
  socket.on("close", () => open.delete(socket));
  return socket;
}

/** Whether something accepts a connection on `path`. */
const isServed = (path: string): Promise<boolean> => new Promise((done) => {
  const probe = createConnection(path);
  probe.once("connect", () => {
    probe.destroy();
    done(true);
  });
  probe.once("error", () => done(false));
});

const listening = (server: Server, path: string): Promise<void> => new Promise((done, failed) => {
  server.once("error", failed);
  server.listen(path, () => {
    server.off("error", failed);
    done();
  });
});

/** Stop `server` listening and end the connections still `open`. */
const closing = (server: Server, open: ReadonlySet<Socket>): Promise<void> => new Promise((done) => {
  server.close(() => done());
  for (const socket of open) socket.destroy();
});

/** What one connection holds: its leases, but for detached ones, and its requests that wait. */
type Held = Readonly<{ leases: Set<string>; pending: Pending[] }>;

type Call = Readonly<{ desk: Desk; socket: Socket; held: Held; message: Message }>;

/** Answer the requests of one connection to `desk` over `socket`, and give back what it holds when it closes. */
function serveConnection(desk: Desk, socket: Socket): void {
  const held: Held = { leases: new Set(), pending: [] };
  socket.on("error", () => socket.destroy());
  socket.on("close", () => giveBack(desk, held));
  readLines(socket, (message) => answerRequest({ desk, socket, held }, message));
}

/** Answer the `message` of the connection `to`. A request that throws is refused: nothing that is sent here may end the instance. */
function answerRequest(to: Omit<Call, "message">, message: Message | null): void {
  const op = message === null ? null : opOf(message.op);
  if (message === null || op === null) return sendLine(to.socket, { ok: false, reason: UNKNOWN_REQUEST });
  const done = attempt(() => op({ ...to, message }));
  if (!done.ok) sendLine(to.socket, { ok: false, reason: messageOf(done.error) });
}

/** The op `name` names, or null: only an op's own name, never one every object has, such as `constructor`. PURE. */
const opOf = (name: unknown): ((call: Call) => void) | null => (typeof name === "string" && Object.hasOwn(OPS, name) ? OPS[name]! : null);

/** `value` when it is a text, else empty. PURE. */
const textOf = (value: unknown): string => (typeof value === "string" ? value : "");

/** Withdraw the requests of a closed connection that wait, and only then give `desk` back its leases, so none of them is given to the connection that closed: both are what it `held`. Those who still wait then have their turn. */
function giveBack(desk: Desk, held: Held): void {
  for (const pending of held.pending) pending.withdraw();
  for (const id of held.leases) desk.release(id);
  desk.serve();
}

/** Each op, answered over its connection. */
const OPS: Readonly<Record<string, (call: Call) => void>> = {
  budget: (call) => budget(call),
  acquire: (call) => acquire(call),
  share: (call) => share(call),
  release: ({ desk, socket, held, message }) => {
    const id = textOf(message.lease);
    held.leases.delete(id);
    sendLine(socket, desk.release(id) ? { ok: true } : { ok: false, reason: `no lease ${id}` });
  },
  heartbeat: ({ desk, socket, message }) => sendLine(socket, { ok: desk.heartbeat(textOf(message.lease)) }),
};

/** Answer the `budget` of the `message` from the `desk` on `socket`, with the leases that hold too little and the asks that wait when there are any. */
function budget({ desk, socket, message }: Call): void {
  const small = desk.small();
  const waiting = desk.waiting();
  sendLine(socket, { ok: true, budget: desk.budget(isPid(message.pid) ? message.pid : null), ...(small.length === 0 ? {} : { small }), ...(waiting.length === 0 ? {} : { waiting }) });
}

/** Put the `share` of the `message` to the `desk` and answer on `socket`. The connection holds nothing by it: the lease is the holder's. */
function share({ desk, socket, message }: Call): void {
  const ask = shareAskOf(message);
  sendLine(socket, typeof ask === "string" ? { ok: false, reason: ask } : desk.share(ask));
}

/** Put the `acquire` of the `message` to the `desk`, answer on `socket`, and keep among what is `held` the lease it gives. */
function acquire({ desk, socket, held, message }: Call): void {
  const ask = askOf(message);
  if (typeof ask === "string") return sendLine(socket, { ok: false, reason: ask });
  held.pending.push(desk.acquire(ask, (answer) => {
    if (answer.ok && answer.lease.detached !== true) held.leases.add(answer.lease.id);
    sendLine(socket, answer);
  }));
}

const isPid = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0;

const isName = (value: unknown): boolean => typeof value === "string" && value !== "" && value.length <= NAME_LIMIT;

/** The parts of an `acquire` a caller may leave out, each with the test it passes when given. */
const OPTIONAL: Readonly<Record<string, (value: unknown) => boolean>> = {
  jobs: (value) => Number.isInteger(value) && (value as number) >= 1,
  minJobs: (value) => Number.isInteger(value) && (value as number) >= 1,
  memoryBytes: (value) => Number.isFinite(value) && (value as number) >= 0,
  scope: isName,
  wait: (value) => typeof value === "boolean",
  detached: (value) => typeof value === "boolean",
  single: (value) => typeof value === "boolean",
  elastic: (value) => typeof value === "boolean",
};

const isCount = (value: unknown): boolean => Number.isInteger(value) && (value as number) >= 1;

/** The parts of a `share`, each with the test it passes: those a caller may leave out pass when not given. */
const SHARE_PARTS: Readonly<Record<string, (value: unknown) => boolean>> = {
  pid: isCount,
  name: isName,
  scope: (value) => value === undefined || isName(value),
  at: (value) => Number.isFinite(value),
  startedJobs: isCount,
  most: (value) => value === undefined || isCount(value),
  perJobBytes: (value) => Number.isFinite(value) && (value as number) > 0,
  running: (value) => Number.isInteger(value) && (value as number) >= 0,
  jobs: (value) => value === undefined || isCount(value),
};

/** The `share` of `message`, or why it is none. PURE. */
function shareAskOf(message: Message): ShareAsk | string {
  const wrong = Object.entries(SHARE_PARTS).find(([key, holds]) => !holds(message[key]));
  if (wrong !== undefined) return `${wrong[0]} is not of its kind`;
  return Object.fromEntries(Object.keys(SHARE_PARTS).flatMap((key) => (message[key] === undefined ? [] : [[key, message[key]]]))) as ShareAsk;
}

/** The request of `message`, or why it is none. PURE. */
function askOf(message: Message): Ask | string {
  const { pid, name } = message;
  if (!isPid(pid)) return "pid must be a process id";
  if (!isName(name)) return "name must be a short non-empty text";
  const given = Object.entries(OPTIONAL).filter(([key]) => message[key] !== undefined);
  const wrong = given.find(([key, holds]) => !holds(message[key]));
  if (wrong !== undefined) return `${wrong[0]} is not of its kind`;
  return { pid, name: name as string, ...Object.fromEntries(given.map(([key]) => [key, message[key]])) };
}
