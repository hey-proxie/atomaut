// @ts-check
/** The jobserver's wire (HEY-143): one JSON object a line, both ways. */
import type { Socket } from "node:net";
import { attempt } from "../../lib/attempt.ts";

/** The longest line either side takes: a request is a few hundred bytes. */
const LINE_LIMIT = 64 * 1024;

export type Message = Record<string, unknown>;

/** Call `onLine` with each JSON object the lines of `socket` hold; null for a line that is none. A line past {@link LINE_LIMIT} ends the connection. */
export function readLines(socket: Socket, onLine: (message: Message | null) => void): void {
  let buffered = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => {
    const lines = (buffered + chunk).split("\n");
    buffered = lines.pop()!;
    if (buffered.length > LINE_LIMIT) return void socket.destroy();
    for (const line of lines) onLine(messageOf(line));
  });
}

/** The object `line` is, or null. PURE. */
function messageOf(line: string): Message | null {
  const read = attempt(() => JSON.parse(line) as unknown);
  return read.ok && isObject(read.value) ? (read.value as Message) : null;
}

/** Whether `value` is an object with keys. PURE. */
const isObject = (value: unknown): boolean => typeof value === "object" && value !== null && !Array.isArray(value);

/** Write `message` on `socket`, unless it has closed. */
export function sendLine(socket: Socket, message: unknown): void {
  if (socket.writable) socket.write(`${JSON.stringify(message)}\n`);
}
