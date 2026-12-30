// @ts-check
/**
 * The jobserver's Unix socket at `<stateDirectory>/jobserver.sock`, mode 0600 (HEY-143), with the ops `budget`, `acquire`, `share`, `hold`, `stopped`, `release`, `heartbeat`, `park`, `resume` and `suite`.
 *
 * A PID IS TURNED INTO THE HOST'S ONCE, as its request arrives (HEY-610, `sandbox-pid.ts`): the desk and everything after it know only the host's.
 *
 * A SOCKET AND NOT THE HTTP API, because a run never holds the person's board key, and because a lease then ends when its holder's connection closes, as a token of `make`'s jobserver does.
 *
 * A SOCKET THAT HAS JUST STARTED TO LISTEN KEEPS EVERY `acquire` AND `suite` for a while (HEY-339), so the commands that run are back on the ledger, by `hold`, before any core is given out. It then answers them in the order they say they first asked (HEY-552).
 */
import { chmodSync, rmSync } from "node:fs";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";

import { attempt, messageOf } from "../../lib/attempt.ts";
import { present } from "../../lib/present.ts";
import type { Desk } from "./desk.ts";
import { idleLeases } from "./idle-cores.ts";
import type { Ask, HoldAsk, Message, ShareAsk, StoppedAsk, WaitingAsk } from "./index.types.ts";
import { learntLines } from "./learnt-cores.ts";
import { readLines, sendLine } from "./lines.ts";
import { parkedIn } from "./parking.ts";
import { sandboxPids } from "./sandbox-pid.ts";
import type { HostPidOf } from "./sandbox-pid.types.ts";
import type { Call, CallHandler, Held, JobserverSocket, KeptAnswer, KeptRequest, LineHandler, Serving, ValueTest } from "./socket.types.ts";

/** The socket of the instance whose state is at `stateDirectory`. */
export const jobserverSocket = (stateDirectory: string): string => join(stateDirectory, "jobserver.sock");

/** The longest name of a command or of its scope. */
const NAME_LIMIT = 200;

const UNKNOWN_REQUEST = "a request is one JSON object a line, with an op of budget, acquire, share, hold, stopped, release, heartbeat, park, resume or suite";

/**
 * Serve `desk` on the socket at `path`, over one a stopped instance left there, telling `onError` of an error of the listening socket, such as a connection it cannot accept. REJECTS when it cannot listen there, or when
 * another jobserver answers on it. An `acquire` that arrives in the first `settleMs` of listening is answered once they pass. `onAsk` is told of each `acquire` just before the desk sizes it, and `hostPidOf` turns a sandboxed pid into the host's.
 */
export async function serveJobserver(path: string, desk: Desk, { onError = () => {}, settleMs = 0, onAsk, hostPidOf = sandboxPids() }: Serving = {}): Promise<JobserverSocket> {
  if (await isServed(path)) throw new Error(`a jobserver already answers on ${path}`);
  rmSync(path, { force: true });
  const open = new Set<Socket>();
  const gate = new Gate(settleMs);
  const server = createServer((socket) => serveConnection({ desk, gate, onAsk, hostPidOf }, tracked(socket, open)));
  await listening(server, path);
  gate.opensLater();
  server.on("error", onError);
  chmodSync(path, 0o600);
  return servedSocket(server, open, gate);
}

/** What closes the `listener` of a server, its `open` connections and what its `gate` keeps. */
function servedSocket(listener: Server, open: ReadonlySet<Socket>, gate: Gate): JobserverSocket {
  return { listener, close: () => {
    gate.drop();
    return closing(listener, open);
  } };
}

/** The requests kept until the jobserver has settled, answered as {@link inAskedOrder} orders them. It keeps none when it takes no time to settle. */
export class Gate {
  readonly #settleMs: number;
  #kept: KeptRequest[] | null;
  #timer: NodeJS.Timeout | null = null;

  constructor(settleMs: number) {
    this.#settleMs = settleMs;
    this.#kept = settleMs > 0 ? [] : null;
  }

  /** Count the time to settle from now. */
  opensLater(): void {
    if (this.#kept !== null) this.#timer = setTimeout(() => this.#open(), this.#settleMs);
  }

  /** Keep `answer`, of a request first made at `askedAt`, for when the jobserver has settled; false when it already has, and `answer` is not kept. */
  keep(answer: KeptAnswer, askedAt: number = Infinity): boolean {
    this.#kept?.push({ answer, askedAt });
    return this.#kept !== null;
  }

  /** Answer nothing more that was kept. */
  drop(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
  }

  #open(): void {
    const kept = this.#kept ?? [];
    this.#kept = null;
    for (const { answer } of inAskedOrder(kept)) answer();
  }
}

/** The `kept` requests, those that say when they were first made in that order among themselves, and every other where it arrived: only a suite says so, and it passes no ask of another kind. PURE. */
function inAskedOrder(kept: readonly KeptRequest[]): KeptRequest[] {
  const saying = kept.filter(isSayingWhen).toSorted((a, b) => a.askedAt - b.askedAt);
  let next = 0;
  return kept.map((each) => (isSayingWhen(each) ? present(saying[next++], "a kept request for each place of one that says when") : each));
}

const isSayingWhen = ({ askedAt }: KeptRequest): boolean => askedAt !== Infinity;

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

/** Answer the requests of one connection to `desk` over `socket`, telling `onAsk` of each `acquire` and keeping at `gate` those that must wait, with each pid turned into the host's by `hostPidOf`, and give back what it holds when it closes. */
function serveConnection({ desk, gate, onAsk, hostPidOf }: Pick<Call, "desk" | "gate" | "onAsk"> & Required<Pick<Serving, "hostPidOf">>, socket: Socket): void {
  const held: Held = { leases: new Set(), pending: [], parked: new Set() };
  socket.on("error", () => socket.destroy());
  socket.on("close", () => giveBack(desk, held));
  const to = { desk, gate, socket, held, onAsk };
  readLines(socket, inTurn(to, hostPidOf));
}

/** What answers each request of the connection `to` in the order it came: a sandboxed pid takes a look at the host, by `hostPidOf`, and nothing overtakes it. A connection that closed meanwhile is given nothing. */
function inTurn(to: Omit<Call, "message">, hostPidOf: HostPidOf): LineHandler {
  let last = Promise.resolve();
  const answerAfter = async (previous: Promise<void>, message: Message | null): Promise<void> => {
    await previous;
    const translated = message === null ? null : await onHost(message, hostPidOf);
    if (!to.socket.destroyed) answerRequest(to, translated);
  };
  return (message) => {
    last = answerAfter(last, message);
  };
}

/** `message` with the host's pid, which `hostPidOf` gives, for the one it names in its `pidNamespace`, and that one kept as `askedPid`; as it is when it says neither. */
async function onHost({ askedPid: _unused, ...message }: Message, hostPidOf: HostPidOf): Promise<Message> {
  const { pid, pidNamespace } = message;
  if (typeof pidNamespace !== "string" || !isPid(pid)) return message;
  return { ...message, pid: await hostPidOf(pid, pidNamespace), askedPid: pid };
}

/** Answer the `message` of the connection `to`. A request that throws is refused: nothing that is sent here may end the instance. */
function answerRequest(to: Omit<Call, "message">, message: Message | null): void {
  const op = message === null ? null : opOf(message.op);
  if (message === null || op === null) return sendLine(to.socket, { ok: false, reason: UNKNOWN_REQUEST });
  const isAdmission = message.op === "acquire" || message.op === "suite";
  if (isAdmission && to.gate.keep(() => answerKept(to, message), typeof message.askedAt === "number" ? message.askedAt : undefined)) return;
  const done = attempt(() => op({ ...to, message }));
  if (!done.ok) sendLine(to.socket, { ok: false, reason: messageOf(done.error) });
}

/** Answer the `message` that was kept for the connection `to`, unless it has closed since. */
function answerKept(to: Omit<Call, "message">, message: Message): void {
  if (!to.socket.destroyed) answerRequest(to, message);
}

/** The op `name` names, or null: only an op's own name, never one every object has, such as `constructor`. PURE. */
const opOf = (name: unknown): CallHandler | null => (typeof name === "string" && Object.hasOwn(OPS, name) ? OPS[name] : null);

/** `value` when it is a text, else empty. PURE. */
const textOf = (value: unknown): string => (typeof value === "string" ? value : "");

/** Withdraw the requests of a closed connection that wait, and only then give `desk` back its leases, so none of them is given to the connection that closed: both are what it `held`. Those who still wait then have their turn. */
function giveBack(desk: Desk, held: Held): void {
  for (const pending of held.pending) pending.withdraw();
  for (const id of held.leases) desk.release(id);
  for (const pid of held.parked) desk.unpark(pid, held);
  desk.serve();
}

/** Each op, answered over its connection. */
const OPS: Readonly<Record<string, CallHandler>> = {
  budget: (call) => budget(call),
  acquire: (call) => acquire(call),
  share: (call) => share(call),
  hold: (call) => hold(call),
  stopped: (call) => stopped(call),
  park: (call) => park(call),
  resume: (call) => resume(call),
  suite: (call) => suite(call),
  release: ({ desk, socket, held, message }) => {
    const id = textOf(message.lease);
    held.leases.delete(id);
    sendLine(socket, desk.release(id) ? { ok: true } : { ok: false, reason: `no lease ${id}` });
  },
  heartbeat: ({ desk, socket, message }) => sendLine(socket, { ok: desk.heartbeat(textOf(message.lease)) }),
};

/** Answer the `budget` of the `message` from the `desk` on `socket`, with what is held, what each lease has booked and uses, the leases that hold too little, those their CPU quota holds back, those booked at what their command was seen to use, those that use far fewer cores than they have or had, those that give cores back and the asks that wait when there are any. */
function budget({ desk, socket, message }: Call): void {
  const small = desk.small();
  const waiting = asAsked(desk.waiting(), message);
  const heldBack = desk.heldBack();
  const parked = parkedIn(desk.leases());
  const givingBack = desk.givingBack();
  const idleCores = idleLeases(desk.leases());
  const leases = desk.leaseMemory();
  const learnt = learntLines(desk.leases());
  sendLine(socket, { ok: true, ...(givingBack.length > 0 && { givingBack }), budget: desk.budget(isPid(message.pid) ? message.pid : null), held: desk.held(), ...(small.length > 0 && { small }), ...(heldBack.length > 0 && { heldBack }), ...(waiting.length > 0 && { waiting }), ...(parked.length > 0 && { parked }), ...(idleCores.length > 0 && { idleCores }), ...(leases.length > 0 && { leases }), ...(learnt.length > 0 && { learnt }) });
}

/** `waiting`, with the asks of the caller, whose host's pid is `pid`, named by the `askedPid` it sent, by which a sandboxed one finds its own. PURE. */
const asAsked = (waiting: WaitingAsk[], { pid, askedPid }: Message): WaitingAsk[] =>
  (askedPid === undefined ? waiting : waiting.map((each) => (each.pid === pid ? { ...each, pid: askedPid as number } : each)));

/** Put the `share` of the `message` to the `desk` and answer on `socket`. The connection holds nothing by it: the lease is the holder's. */
function share({ desk, socket, message }: Call): void {
  const ask = partsOf<ShareAsk>(message, SHARE_PARTS);
  sendLine(socket, typeof ask === "string" ? { ok: false, reason: ask } : desk.share(ask));
}

/** Put the `hold` of the `message` to the `desk`, answer on `socket`, and keep among what is `held` the lease, which so ends with this connection. */
function hold({ desk, socket, held, message }: Call): void {
  const ask = partsOf<HoldAsk>(message, HOLD_PARTS);
  if (typeof ask === "string") return sendLine(socket, { ok: false, reason: ask });
  const answer = desk.hold(ask);
  if (answer.ok) held.leases.add(answer.lease.id);
  sendLine(socket, answer.ok ? { ok: true, lease: answer.lease.id } : answer);
}

/** Put the `stopped` of the `message` to the `desk` and answer on `socket`. */
function stopped({ desk, socket, message }: Call): void {
  const ask = partsOf<StoppedAsk>(message, STOPPED_PARTS);
  sendLine(socket, typeof ask === "string" ? { ok: false, reason: ask } : desk.stopped(ask));
}

/** Have the `desk` park the lease of the process the `message` names, for as long as this connection, which `held` is of, is open, and answer on `socket`. */
function park({ desk, socket, held, message }: Call): void {
  const { pid } = message;
  if (!isPid(pid) || !desk.park(pid, held)) return sendLine(socket, { ok: false, reason: "no lease to park" });
  held.parked.add(pid);
  sendLine(socket, { ok: true });
}

/** Put the `resume` of the `message` to the `desk`, answer on `socket`, and keep among what is `held` the request, which is withdrawn with this connection. */
function resume({ desk, socket, held, message }: Call): void {
  const { pid } = message;
  if (!isPid(pid)) return sendLine(socket, { ok: false, reason: "pid must be a process id" });
  held.pending.push(desk.resume(pid, (answer) => sendLine(socket, answer)));
}

/** Put the `suite` of the `message` to the `desk` and answer on `socket`; the request, and the lease it parks, are kept among what is `held`, so both end with this connection. */
function suite({ desk, socket, held, message }: Call): void {
  const { pid, askedAt } = message;
  if (!isPid(pid)) return sendLine(socket, { ok: false, reason: "pid must be a process id" });
  held.parked.add(pid);
  held.pending.push(desk.suite({ pid, by: held, ...(typeof askedAt === "number" && { askedAt }) }, (answer) => sendLine(socket, answer)));
}

/** Put the `acquire` of the `message` to the `desk`, answer on `socket`, telling `onAsk` first, and keep among what is `held` the lease it gives. */
function acquire({ desk, socket, held, message, onAsk }: Call): void {
  const ask = askOf(message);
  if (typeof ask === "string") return sendLine(socket, { ok: false, reason: ask });
  onAsk?.(ask);
  held.pending.push(desk.acquire(ask, (answer) => {
    if (answer.ok && answer.lease.detached !== true) held.leases.add(answer.lease.id);
    sendLine(socket, answer);
  }));
}

const isPid = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

const isName = (value: unknown): boolean => typeof value === "string" && value !== "" && value.length <= NAME_LIMIT;

/** The parts of an `acquire` a caller may leave out, each with the test it passes when given. */
const OPTIONAL: Readonly<Record<string, ValueTest>> = {
  jobs: (value) => Number.isSafeInteger(value) && (value as number) >= 1,
  minJobs: (value) => Number.isSafeInteger(value) && (value as number) >= 1,
  memoryBytes: (value) => Number.isFinite(value) && (value as number) >= 0,
  command: isName,
  scope: isName,
  wait: (value) => typeof value === "boolean",
  detached: (value) => typeof value === "boolean",
  single: (value) => typeof value === "boolean",
  elastic: (value) => typeof value === "boolean",
  capsApart: (value) => typeof value === "boolean",
  wide: (value) => typeof value === "boolean",
  suite: (value) => typeof value === "boolean",
  askedAt: (value) => Number.isFinite(value),
  learnCores: (value) => typeof value === "boolean",
};

const isCount = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) >= 1;

/** The parts of a `share`, each with the test it passes: those a caller may leave out pass when not given. */
const SHARE_PARTS: Readonly<Record<string, ValueTest>> = {
  pid: isCount,
  name: isName,
  command: (value) => value === undefined || isName(value),
  scope: (value) => value === undefined || isName(value),
  at: (value) => Number.isFinite(value),
  startedJobs: isCount,
  most: (value) => value === undefined || isCount(value),
  least: (value) => value === undefined || isCount(value),
  perJobBytes: (value) => Number.isFinite(value) && (value as number) > 0,
  allowedPerJobBytes: (value) => value === undefined || (Number.isFinite(value) && (value as number) > 0),
  running: (value) => Number.isSafeInteger(value) && (value as number) >= 0,
  jobs: (value) => value === undefined || isCount(value),
};

const isBytes = (value: unknown): boolean => Number.isFinite(value) && (value as number) >= 0;

/** Whether `value` is left out, or passes `isPart`. PURE. */
const optional = (isPart: ValueTest) => (value: unknown): boolean => value === undefined || isPart(value);

/** The longest reason a local estimate is said to have been used for. */
export const REASON_LIMIT = 500;

/** Whether `value` is what an elastic lease keeps. PURE. */
function isElasticPart(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const { startedJobs, perJobBytes, allowedPerJobBytes, most, least, workers } = value as Message;
  return isCount(startedJobs) && isBytes(perJobBytes) && (perJobBytes as number) > 0 && optional(isBytes)(allowedPerJobBytes) && [most, least, workers].every(optional(isCount));
}

/** Whether `value` is the record of a lease booked at what its command was seen to use. PURE. */
function isLearntPart(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const { had, used, runs, limit } = value as Message;
  return isCount(had) && isBytes(used) && isCount(runs) && optional(isBytes)(limit);
}

/** The parts of a `hold`, as {@link SHARE_PARTS} are those of a `share`. */
const HOLD_PARTS: Readonly<Record<string, ValueTest>> = {
  pid: isCount,
  name: isName,
  command: optional(isName),
  scope: optional(isName),
  jobs: isCount,
  memoryBytes: isBytes,
  allowedBytes: optional(isBytes),
  at: isBytes,
  asked: optional(isCount),
  single: optional((value) => typeof value === "boolean"),
  elastic: optional(isElasticPart),
  baselineBytes: optional(isBytes),
  givesBack: optional((value) => typeof value === "boolean"),
  suite: optional(isCount),
  learnt: optional(isLearntPart),
  wasFixed: optional((value) => typeof value === "boolean"),
  estimated: optional((value) => typeof value === "string" && value.length <= REASON_LIMIT),
};

const STOPPED_PARTS: Readonly<Record<string, ValueTest>> = { pid: isCount, scope: isName, peakBytes: isBytes, capBytes: isBytes };

/** The parts of `message` that `parts` names, or why they are not those. PURE. */
function partsOf<T>(message: Message, parts: Readonly<Record<string, ValueTest>>): T | string {
  const wrong = Object.entries(parts).find(([key, holds]) => !holds(message[key]));
  if (wrong !== undefined) return `${wrong[0]} is not of its kind`;
  return Object.fromEntries(Object.keys(parts).flatMap((key) => (message[key] === undefined ? [] : [[key, message[key]]]))) as T;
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
