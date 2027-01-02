/** `hc`'s API on its socket: JSON-RPC 2.0, one message per line. A connection opens nothing by itself: an `hc` client command would start a core. */
import { once } from "node:events";
import { createConnection, type Socket } from "node:net";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

import { HcError } from "./hc-error.ts";
import type { Answer, HcEvent, HcReply } from "./index.types.ts";

const ANSWER_LIMIT = 60_000;

export class HcConnection {
  readonly events: HcEvent[] = [];
  private readonly socket: Socket;
  private readonly waiting = new Map<number, Answer>();
  private lastId = 0;

  /** `readline` passes the errors of `socket` on, and one with no listener would end the process: both are listened to. */
  private constructor(socket: Socket) {
    this.socket = socket;
    const lines = createInterface({ input: socket });
    lines.on("line", (line) => this.take(JSON.parse(line) as HcReply));
    lines.on("error", () => this.abandon());
    socket.on("error", () => this.abandon());
    socket.on("close", () => this.abandon());
  }

  static async open(socketPath: string): Promise<HcConnection> {
    const socket = createConnection(socketPath);
    await once(socket, "connect");
    return new HcConnection(socket);
  }

  /** The result of `method` with `parameters`; a closed connection fails at once, and a core that does not answer fails after a minute. */
  async call<Result = Record<string, unknown>>(method: string, parameters: Record<string, unknown> = {}): Promise<Result> {
    if (this.socket.destroyed) throw new HcError(`${method}: the connection is closed`, { kind: "closed" });
    const answered = new AbortController();
    const { error, result } = await Promise.race([this.send(method, parameters), unanswered(method, answered.signal)]);
    answered.abort();
    if (error) throw new HcError(`${method}: ${error.message}`, { kind: error.data?.kind ?? "unknown" });
    return result as Result;
  }

  close(): void {
    this.socket.destroy();
  }

  private send(method: string, parameters: Record<string, unknown>): Promise<HcReply> {
    const id = ++this.lastId;
    const reply = new Promise<HcReply>((resolve) => this.waiting.set(id, resolve));
    this.socket.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params: parameters })}\n`);
    return reply;
  }

  private take(reply: HcReply): void {
    if (reply.method === "event" && reply.params) this.events.push(reply.params);
    if (reply.id === undefined) return;
    this.waiting.get(reply.id)?.(reply);
    this.waiting.delete(reply.id);
  }

  private abandon(): void {
    for (const [id, answer] of this.waiting) answer({ id, error: { message: "the connection closed" } });
    this.waiting.clear();
  }
}

/** Fails after the limit unless `answered` says the answer to `method` came first. */
async function unanswered(method: string, answered: AbortSignal): Promise<never> {
  await sleep(ANSWER_LIMIT, undefined, { signal: answered });
  throw new HcError(`${method}: no answer`, { kind: "timeout" });
}
