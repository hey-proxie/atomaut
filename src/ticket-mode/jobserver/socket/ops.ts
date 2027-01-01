// @ts-check
/** What each op of the socket asks of the desk, and what it answers over its connection. */
import { learntLines } from "../booking/learnt-cores.ts";
import type { HoldAsk, Message, ShareAsk, StoppedAsk, WaitingAsk } from "../index.types.ts";
import { idleLeases } from "../resizing/idle-cores.ts";
import { lentLines } from "../resizing/loans.ts";
import type { Call, CallHandler } from "../socket.types.ts";
import { parkedIn } from "../waiting/parking.ts";
import { sendLine } from "./lines.ts";
import { askOf, HOLD_PARTS, isPid, partsOf, SHARE_PARTS, STOPPED_PARTS, textOf } from "./request-parts.ts";

/** Each op, answered over its connection. */
export const OPS: Readonly<Record<string, CallHandler>> = {
  budget: (call) => budget(call),
  acquire: (call) => acquire(call),
  share: (call) => share(call),
  hold: (call) => hold(call),
  stopped: (call) => stopped(call),
  park: (call) => park(call),
  keep: (call) => keep(call),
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
  const lent = lentLines(desk.leases());
  sendLine(socket, { ok: true, ...(givingBack.length > 0 && { givingBack }), budget: desk.budget(isPid(message.pid) ? message.pid : null), held: desk.held(), ...(small.length > 0 && { small }), ...(heldBack.length > 0 && { heldBack }), ...(waiting.length > 0 && { waiting }), ...(parked.length > 0 && { parked }), ...(idleCores.length > 0 && { idleCores }), ...(leases.length > 0 && { leases }), ...(learnt.length > 0 && { learnt }), ...(lent.length > 0 && { lent }) });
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

/** Have the `desk` leave the lease of the process the `message` names its cores, and answer on `socket` how many those are. */
function keep({ desk, socket, message }: Call): void {
  const { pid } = message;
  const jobs = isPid(pid) ? desk.keepCores(pid) : null;
  sendLine(socket, jobs === null ? { ok: false, reason: "no lease to keep whole" } : { ok: true, jobs });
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
