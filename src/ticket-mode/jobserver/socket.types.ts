import type { Server, Socket } from "node:net";

import type { Desk } from "./desk.ts";
import type { Pending } from "./desk.types.ts";
import type { Ask, Message } from "./index.types.ts";
import type { HostPidOf } from "./socket/sandbox-pid.types.ts";
import type { Gate } from "./socket/settle-gate.ts";

/** A jobserver's listening socket, and how to close it: its listener, and the close that ends its connections. */
export type JobserverSocket = Readonly<{ listener: Server; close: () => Promise<void> }>;

/** Where errors of the listening socket go, how long after it starts to listen no `acquire` is answered, and what turns a sandboxed pid into the host's (this machine's when absent). */
export type Serving = Readonly<{ onError?: (error: Error) => void; settleMs?: number; onAsk?: AskSeen; hostPidOf?: HostPidOf }>;

/** Told of each `acquire` just before the desk sizes it. */
export type AskSeen = (ask: Ask) => void;

/** A request kept until the jobserver has settled, which answers it. */
export type KeptAnswer = () => void;

/** What one connection holds: its leases, but for detached ones, its requests that wait, and the processes whose leases it has parked. */
export type Held = Readonly<{ leases: Set<string>; pending: Pending[]; parked: Set<number> }>;

/** One request being answered: the desk, the gate, the socket, what its connection holds, and the message. */
export type Call = Readonly<{ desk: Desk; gate: Gate; socket: Socket; held: Held; message: Message; onAsk?: AskSeen }>;

/** A function that answers one request. */
export type CallHandler = (call: Call) => void;

/** A test of one value of a request, such as its jobs or its op. */
export type ValueTest = (value: unknown) => boolean;

/** A kept request's answer, and when the request says it was first made (`Infinity` when it does not). */
export type KeptRequest = Readonly<{ answer: KeptAnswer; askedAt: number }>;

/** Takes each line a connection sends, null for one that is not JSON. */
export type LineHandler = (message: Message | null) => void;
