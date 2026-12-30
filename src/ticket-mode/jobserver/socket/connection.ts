// @ts-check
/**
 * One connection of the socket: its requests answered in the order they came, and what it holds given back when it closes.
 *
 * A PID IS TURNED INTO THE HOST'S ONCE, as its request arrives (HEY-610, `sandbox-pid.ts`): the desk and everything after it know only the host's.
 */
import type { Socket } from "node:net";

import { attempt, messageOf } from "../../../lib/attempt.ts";
import type { Desk } from "../desk.ts";
import type { Message } from "../index.types.ts";
import { readLines, sendLine } from "../lines.ts";
import type { HostPidOf } from "../sandbox-pid.types.ts";
import type { Call, CallHandler, Held, LineHandler, Serving } from "../socket.types.ts";
import { OPS } from "./ops.ts";
import { isPid } from "./request-parts.ts";

const UNKNOWN_REQUEST = "a request is one JSON object a line, with an op of budget, acquire, share, hold, stopped, release, heartbeat, park, resume or suite";

/** Answer the requests of one connection to `desk` over `socket`, telling `onAsk` of each `acquire` and keeping at `gate` those that must wait, with each pid turned into the host's by `hostPidOf`, and give back what it holds when it closes. */
export function serveConnection({ desk, gate, onAsk, hostPidOf }: Pick<Call, "desk" | "gate" | "onAsk"> & Required<Pick<Serving, "hostPidOf">>, socket: Socket): void {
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

/** Withdraw the requests of a closed connection that wait, and only then give `desk` back its leases, so none of them is given to the connection that closed: both are what it `held`. Those who still wait then have their turn. */
function giveBack(desk: Desk, held: Held): void {
  for (const pending of held.pending) pending.withdraw();
  for (const id of held.leases) desk.release(id);
  for (const pid of held.parked) desk.unpark(pid, held);
  desk.serve();
}
