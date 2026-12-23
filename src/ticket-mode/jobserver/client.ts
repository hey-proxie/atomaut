// @ts-check
/** The client of the jobserver's socket (HEY-143): one request at a time, on a connection whose closing gives back what it holds. */
import { createConnection, type Socket } from "node:net";
import type { Budget } from "./budget.ts";
import type { Answer, Ask, HoldAsk, ShareAnswer, ShareAsk } from "./desk.ts";
import type { SmallLease } from "./elastic.ts";
import { type Message, readLines, sendLine } from "./lines.ts";
import type { WaitingAsk } from "./waiting.ts";

/** The jobserver did not answer. */
export class JobserverUnreachable extends Error {}

export type Released = Readonly<{ ok: boolean; reason?: string }>;

/** A budget, with the leases that hold too little (HEY-291) and the asks that wait (HEY-306) when there are any. */
export type BudgetAnswer = Budget & Readonly<{ small?: readonly SmallLease[]; waiting?: readonly WaitingAsk[] }>;

/** A connection to the jobserver. Each call rejects with {@link JobserverUnreachable} when it gets no answer. */
export type JobserverClient = Readonly<{
  budget: (pid: number) => Promise<BudgetAnswer>;
  share: (ask: ShareAsk) => Promise<ShareAnswer>;
  acquire: (ask: Ask, onWaiting: (reason: string) => void) => Promise<Answer>;
  release: (lease: string) => Promise<Released>;
  hold: (ask: HoldAsk) => Promise<Released>;
  /** Resolves when the connection has closed, from either end. */
  closed: Promise<void>;
  close: () => void;
}>;

/** How long a first answer is waited for. A request that waits for its turn is not timed. */
const ANSWER_MS = 10_000;

/** Send one request and resolve with its final answer, telling `onWaiting` of one that says it waits. */
type Send = (request: Message, onWaiting?: (reason: string) => void) => Promise<Message>;

/** Connect to the jobserver on `path`, giving each first answer `answerMs`. */
export async function connectJobserver(path: string, answerMs: number = ANSWER_MS): Promise<JobserverClient> {
  const socket = await connected(path);
  return clientOf(socket, sender(socket, answerMs));
}

/** The client that sends over `socket` with `send`. */
function clientOf(socket: Socket, send: Send): JobserverClient {
  const closed = new Promise<void>((done) => void socket.once("close", () => done()));
  return {
    budget: async (pid) => budgetOf(await send({ op: "budget", pid })),
    share: async (ask) => (await send({ op: "share", ...ask })) as ShareAnswer,
    acquire: async (ask, onWaiting) => (await send({ op: "acquire", ...ask }, onWaiting)) as Answer,
    release: async (lease) => (await send({ op: "release", lease })) as Released,
    hold: async (ask) => (await send({ op: "hold", ...ask })) as Released,
    closed,
    close: () => void socket.end(),
  };
}

/** The `budget` an answer to a `budget` holds, with its `small` leases and its `waiting` asks when it names any. PURE. */
const budgetOf = ({ budget, small, waiting }: Message): BudgetAnswer =>
  ({ ...(budget as Budget), ...(small === undefined ? {} : { small: small as SmallLease[] }), ...(waiting === undefined ? {} : { waiting: waiting as WaitingAsk[] }) });

/** A socket connected to `path`. */
const connected = (path: string): Promise<Socket> => new Promise((done, failed) => {
  const socket = createConnection(path);
  socket.once("connect", () => done(socket));
  socket.once("error", (err) => failed(new JobserverUnreachable(err.message)));
});

/** The request that is out: what takes its answer, and what gives up on it. */
type Waiting = Readonly<{ take: (message: Message | null) => void; fail: (why: string) => void }>;

/** A {@link Send} over `socket`, giving each first answer `answerMs`. One request at a time. */
function sender(socket: Socket, answerMs: number): Send {
  let current: Waiting | null = null;
  readLines(socket, (message) => current?.take(message));
  socket.on("error", () => socket.destroy());
  socket.on("close", () => current?.fail("the connection closed"));
  return (request, onWaiting) => new Promise((done, failed) => {
    if (socket.destroyed) return void failed(new JobserverUnreachable("the connection closed"));
    current = waitingFor({ done, failed, onWaiting }, answerMs);
    sendLine(socket, request);
  });
}

type Outcome = Readonly<{ done: (message: Message) => void; failed: (err: Error) => void; onWaiting?: (reason: string) => void }>;

/** The wait for one answer, which calls `done` or `failed` once, after `answerMs` at the latest unless the jobserver says the request waits, which `onWaiting` is told. */
function waitingFor({ done, failed, onWaiting }: Outcome, answerMs: number): Waiting {
  const fail = (why: string): void => {
    clearTimeout(timer);
    failed(new JobserverUnreachable(why));
  };
  const timer = setTimeout(() => fail(`no answer within ${answerMs / 1000} s`), answerMs);
  return { take: (message) => take(message, { done, fail, onWaiting, timer }), fail };
}

type Taking = Readonly<{ done: (message: Message) => void; fail: (why: string) => void; onWaiting?: (reason: string) => void; timer: NodeJS.Timeout }>;

/** Take the `message` of the request that waits: it is `done` with it or it may `fail`, `onWaiting` is told that it waits, and either way its `timer` ends. */
function take(message: Message | null, { done, fail, onWaiting, timer }: Taking): void {
  clearTimeout(timer);
  if (message === null) return fail("the answer was not JSON");
  if (message.waiting === true) return onWaiting?.(String(message.reason));
  done(message);
}
