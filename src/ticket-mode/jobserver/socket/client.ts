// @ts-check
/** The client of the jobserver's socket (HEY-143): one request at a time, on a connection whose closing gives back what it holds.
 *
 * A REQUEST THAT NAMES A PID ALSO SAYS WHOSE NUMBERS THOSE ARE (HEY-610): the pid namespace of this process, as a sandboxed command's pid is another process's on the host. */
import { readlink } from "node:fs/promises";
import { createConnection, type Socket } from "node:net";

import { attemptAsync } from "../../../lib/attempt.ts";
import type { LearntLine } from "../booking/learnt-cores.types.ts";
import type { LeaseMemory } from "../booking/lease-memory.types.ts";
import { RUN_ENV, RUN_NAMESPACE_ENV } from "../budget-arguments.ts";
import type { Answer, Budget, BudgetAnswer, Held, JobserverClient, KeptAnswer, Message, Released, ShareAnswer, SmallLease, StoppedAnswer, WaitingAsk } from "../index.types.ts";
import type { GivingBack } from "../resizing/called-back.types.ts";
import type { HeldBack } from "../resizing/held-back.types.ts";
import type { IdleCores } from "../resizing/idle-cores.types.ts";
import type { LentLine } from "../resizing/loans.types.ts";
import type { ParkedWords } from "../waiting/parking.types.ts";
import type { Numbering, Outcome, Send, Sending, Taking, Waiting } from "./client.types.ts";
import { readLines, sendLine } from "./lines.ts";

/** The jobserver did not answer. */
export class JobserverUnreachableError extends Error {
  override name = "JobserverUnreachableError";
}

/** How long a first answer is waited for. A request that waits for its turn is not timed. */
const ANSWER_MS = 10_000;

/** Connect to the jobserver on `path`, giving each first answer `answerMs`, for a caller with `environment`. */
export async function connectJobserver(path: string, answerMs: number = ANSWER_MS, environment: NodeJS.ProcessEnv = process.env): Promise<JobserverClient> {
  const numbering = await numberingIn(environment);
  const socket = await connected(path);
  return clientOf(socket, sender(socket, { answerMs, numbering }));
}

/** The client that sends over `socket` with `send`. */
function clientOf(socket: Socket, send: Send): JobserverClient {
  return {
    budget: async (pid) => budgetOf(await send({ op: "budget", pid })),
    share: async (ask) => (await send({ op: "share", ...ask })) as ShareAnswer,
    acquire: async (ask, onWaiting) => (await send({ op: "acquire", ...ask }, onWaiting)) as Answer,
    release: async (lease) => (await send({ op: "release", lease })) as Released,
    hold: async (ask) => (await send({ op: "hold", ...ask })) as Released,
    stopped: async (ask) => (await send({ op: "stopped", ...ask })) as StoppedAnswer,
    keep: async (pid) => (await send({ op: "keep", pid })) as KeptAnswer,
    ...parkingOf(send), ...closingOf(socket),
  };
}

/** The end of the connection over `socket`: when it comes, how to ask for it, and how to let the process end while it is open. */
function closingOf(socket: Socket): Pick<JobserverClient, "closed" | "close" | "unref" | typeof Symbol.dispose> {
  const closed = new Promise<void>((done) => void socket.once("close", () => done()));
  const close = () => void socket.end();
  return { closed, close, unref: () => void socket.unref(), [Symbol.dispose]: close };
}

/** The calls that park a lease, or book it as a suite's, sent with `send`. */
const parkingOf = (send: Send): Pick<JobserverClient, "park" | "suite"> => ({
  suite: async (pid, onWaiting, askedAt) => (await send({ op: "suite", pid, askedAt }, onWaiting)) as Answer,
  park: async (pid) => (await send({ op: "park", pid })) as Released,
});

/** The `budget` an answer to a `budget` holds, with what is `held` when the board says, what its `leases` booked and use, those `learnt`, and its `small` leases, those `heldBack`, its `lent` cores, `idleCores`, `parked` or `givingBack` and its `waiting` asks when it names any. PURE. */
const budgetOf = ({ budget, held, small, heldBack, waiting, parked, givingBack, idleCores, leases, learnt, lent }: Message): BudgetAnswer =>
  ({ ...(learnt !== undefined && { learnt: learnt as LearntLine[] }), ...(idleCores !== undefined && { idleCores: idleCores as IdleCores[] }), ...(givingBack !== undefined && { givingBack: givingBack as GivingBack[] }), ...(parked !== undefined && { parked: parked as ParkedWords[] }), ...(budget as Budget), ...(held !== undefined && { held: held as Held }), ...(small !== undefined && { small: small as SmallLease[] }), ...(heldBack !== undefined && { heldBack: heldBack as HeldBack[] }), ...(waiting !== undefined && { waiting: waiting as WaitingAsk[] }), ...(leases !== undefined && { leases: leases as LeaseMemory[] }), ...(lent !== undefined && { lent: lent as LentLine[] }) });

/** A socket connected to `path`. */
const connected = (path: string): Promise<Socket> => new Promise((done, failed) => {
  const socket = createConnection(path);
  socket.once("connect", () => done(socket));
  socket.once("error", (error) => failed(new JobserverUnreachableError(error.message)));
});

/** A {@link Send} over `socket`, giving each first answer `answerMs` and saying of each pid the `numbering` it is of. One request at a time. */
function sender(socket: Socket, { answerMs, numbering }: Sending): Send {
  let current: Waiting | null = null;
  readLines(socket, (message) => current?.take(message));
  socket.on("error", () => socket.destroy());
  socket.on("close", () => current?.fail("the connection closed"));
  return (request, onWaiting) => new Promise((done, failed) => {
    if (socket.destroyed) return void failed(new JobserverUnreachableError("the connection closed"));
    current = waitingFor({ done, failed, onWaiting }, answerMs);
    sendLine(socket, typeof request.pid === "number" ? { ...request, ...numbering(request.pid) } : request);
  });
}

/**
 * Whose numbers a pid is, as `pidNamespace`: this process's own, but for the pid of the `budget run` that `environment` is inside, which is in that run's, as a command in a sandbox of its own still sends it. Nothing where
 * `/proc` does not say, as off Linux.
 */
async function numberingIn(environment: NodeJS.ProcessEnv): Promise<Numbering> {
  const read = await attemptAsync(() => readlink("/proc/self/ns/pid"));
  const own = read.ok ? { pidNamespace: read.value } : {};
  const told = environment[RUN_NAMESPACE_ENV];
  const runPid = Number(environment[RUN_ENV]?.split(":", 1)[0]);
  return (pid) => (pid === runPid && told !== undefined ? { pidNamespace: told } : own);
}

/** The wait for one answer, which calls `done` or `failed` once, after `answerMs` at the latest unless the jobserver says the request waits, which `onWaiting` is told. */
function waitingFor({ done, failed, onWaiting }: Outcome, answerMs: number): Waiting {
  const fail = (why: string): void => {
    clearTimeout(timer);
    failed(new JobserverUnreachableError(why));
  };
  const timer = setTimeout(() => fail(`no answer within ${answerMs / 1000} s`), answerMs);
  return { take: (message) => take(message, { done, fail, onWaiting, timer }), fail };
}

/** Take the `message` of the request that waits: it is `done` with it or it may `fail`, `onWaiting` is told that it waits, and either way its `timer` ends. */
function take(message: Message | null, { done, fail, onWaiting, timer }: Taking): void {
  clearTimeout(timer);
  if (message === null) return fail("the answer was not JSON");
  if (message.waiting === true) return onWaiting?.(String(message.reason));
  done(message);
}
