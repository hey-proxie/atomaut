// @ts-check
/** The jobserver's wire (HEY-143): one JSON object a line, both ways. */
import type { Socket } from "node:net";

import { attempt } from "../../../lib/attempt.ts";
import { present } from "../../../lib/present.ts";
import { isRecord } from "../../../lib/values/is-record.ts";
import type { Message } from "../index.types.ts";
import type { OnLine } from "./lines.types.ts";

/** The longest line either side takes: a request is a few hundred bytes. */
const LINE_LIMIT = 64 * 1024;


/** Call `onLine` with each JSON object the lines of `socket` hold; null for a line that is none. A line past {@link LINE_LIMIT} ends the connection. */
export function readLines(socket: Socket, onLine: OnLine): void {
  let buffered = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => {
    const lines = (buffered + chunk).split("\n");
    buffered = present(lines.pop(), "the last line of what was read");
    if (buffered.length > LINE_LIMIT) return void socket.destroy();
    for (const line of lines) onLine(objectOn(line));
  });
}

/** The object `line` is, or null. PURE. */
function objectOn(line: string): Message | null {
  const read = attempt(() => JSON.parse(line) as unknown);
  return read.ok && isRecord(read.value) ? read.value : null;
}

/** Write `message` on `socket`, unless it has closed. */
export function sendLine(socket: Socket, message: unknown): void {
  if (socket.writable) socket.write(`${JSON.stringify(message)}\n`);
}
