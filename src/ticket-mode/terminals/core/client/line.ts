/**
 * One connection to `hc` in its plain mode: JSON-RPC 2.0, one message a line (HEY-698). A failure of the connection, an answer over its time or a line over
 * the limit closes it and fails every call on it as unanswered. Messages are never logged.
 */
import { once } from "node:events";
import { createConnection, type Socket } from "node:net";
import { StringDecoder } from "node:string_decoder";

import { TerminalUnansweredError } from "../../unanswered.ts";
import { HcRefusedError } from "./errors.ts";
import type { HcLimits, HcMessage, HcMethod, Line, Waiting } from "./index.types.ts";

/**
 * Connect to `socket`. The connection does not keep the process up, so a command that has its answers ends; the timer of a call that is out does.
 * @param socket the core's socket
 * @param limits the times and the longest line
 */
export async function openLine(socket: string, limits: HcLimits): Promise<Line> {
  const connection = createConnection(socket);
  await connected(connection, socket, limits.answerMs);
  connection.unref();
  return lineOver(connection, limits);
}

async function connected(connection: Socket, socket: string, limitMs: number): Promise<void> {
  try {
    await once(connection, "connect", { signal: AbortSignal.timeout(limitMs) });
  } catch (error) {
    connection.destroy();
    throw new TerminalUnansweredError(`hc does not answer at ${socket}. The owner of the host starts hc.`, { cause: error });
  }
}

function lineOver(connection: Socket, limits: HcLimits): Line {
  const calls = new PendingCalls(connection);
  readLines(connection, limits.lineBytes, calls);
  connection.on("error", () => calls.abandon("the connection failed"));
  connection.on("close", () => calls.abandon("the connection closed"));
  return {
    call: (method, parameters) => calls.send(method, parameters, method === "terminal.send" ? limits.sendMs : limits.answerMs),
    isOpen: () => !connection.destroyed,
    close: () => calls.abandon("the connection was closed"),
  };
}

/** Give each line of `connection` to `calls`; one over `lineBytes` abandons them. The decoder holds back a character that a chunk cut in two. */
function readLines(connection: Socket, lineBytes: number, calls: PendingCalls): void {
  const decoder = new StringDecoder("utf8");
  let held = "";
  connection.on("data", (chunk: Buffer) => {
    const lines = (held + decoder.write(chunk)).split("\n");
    held = lines.pop() as string;
    if ([held, ...lines].some((line) => Buffer.byteLength(line) > lineBytes)) return calls.abandon(`a line of hc's passed ${lineBytes} bytes`);
    for (const line of lines) calls.take(line);
  });
}

const refusalOf = (method: HcMethod, kind: string): HcRefusedError => new HcRefusedError(`hc refused ${method} (${kind})`, { kind });

class PendingCalls {
  private readonly waiting = new Map<number, Waiting>();
  private readonly connection: Socket;
  private lastId = 0;

  constructor(connection: Socket) {
    this.connection = connection;
  }

  send(method: HcMethod, parameters: Readonly<Record<string, unknown>>, limitMs: number): Promise<unknown> {
    if (this.connection.destroyed) return Promise.reject(new TerminalUnansweredError(`${method}: the connection to hc is closed`));
    const id = ++this.lastId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.abandon(`no answer in ${limitMs} ms`), limitMs);
      const answer = (message: HcMessage): void => (message.error ? reject(refusalOf(method, message.error.data?.kind ?? "unknown")) : resolve(message.result));
      this.waiting.set(id, { method, answer, fail: reject, timer });
      this.connection.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params: parameters })}\n`);
    });
  }

  /** Take one `line`: a notification, and an answer nobody waits for, are passed over. */
  take(line: string): void {
    const message = parsed(line);
    if (message === null) return this.abandon("hc wrote a line that is no message");
    const call = message.id === undefined ? undefined : this.waiting.get(message.id);
    if (call === undefined) return;
    this.waiting.delete(message.id as number);
    clearTimeout(call.timer);
    call.answer(message);
  }

  abandon(why: string): void {
    const failed = this.waiting.values().toArray();
    this.waiting.clear();
    this.connection.destroy();
    for (const { method, fail, timer } of failed) {
      clearTimeout(timer);
      fail(new TerminalUnansweredError(`${method}: ${why}`));
    }
  }
}

function parsed(line: string): HcMessage | null {
  try {
    const message: unknown = JSON.parse(line);
    return typeof message === "object" && message !== null ? (message as HcMessage) : null;
  } catch {
    return null;
  }
}
