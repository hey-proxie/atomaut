/** `hc`'s API on its socket: JSON-RPC 2.0, one message per line. A connection opens nothing by itself: an `hc` client command would start a core. */
import { once } from "node:events";
import { createConnection, type Socket } from "node:net";
import { createInterface } from "node:readline";

import { HcError } from "./hc-error.ts";
import type { Answer, HcEvent, HcReply } from "./index.types.ts";

export class HcConnection {
  readonly events: HcEvent[] = [];
  private readonly socket: Socket;
  private readonly waiting = new Map<number, Answer>();
  private lastId = 0;

  private constructor(socket: Socket) {
    this.socket = socket;
    createInterface({ input: socket }).on("line", (line) => this.take(JSON.parse(line) as HcReply));
    socket.on("error", () => this.abandon());
    socket.on("close", () => this.abandon());
  }

  static async open(socketPath: string): Promise<HcConnection> {
    const socket = createConnection(socketPath);
    await once(socket, "connect");
    return new HcConnection(socket);
  }

  async call<Result = Record<string, unknown>>(method: string, parameters: Record<string, unknown> = {}): Promise<Result> {
    const id = ++this.lastId;
    const answered = new Promise<HcReply>((resolve) => this.waiting.set(id, resolve));
    this.socket.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params: parameters })}\n`);
    const { error, result } = await answered;
    if (error) throw new HcError(`${method}: ${error.message}`, { kind: error.data?.kind ?? "unknown" });
    return result as Result;
  }

  close(): void {
    this.socket.destroy();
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
