/** A core's socket with nothing behind it (HEY-698): it answers each call as the test says. */
import { once } from "node:events";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import path from "node:path";
import { createInterface } from "node:readline";

import { socketSafeBase } from "../../../../../scripts/herdr-core/scratch.ts";
import type { Answering, FakeAnswer, FakeCore, Served } from "./fake-core.test.support.types.ts";
import { HC_GENERATION, HC_METHODS, HC_VERSION } from "./protocol.ts";

export const HELLO = { generation: HC_GENERATION, version: HC_VERSION, methods: [...HC_METHODS] };

const GREETED: FakeAnswer = { result: HELLO };
const REFUSED = -32_000;

/** Listen in a new folder of the test's own: `answer` says what each call gets, and `greeting` what `hello` does. */
export async function fakeCore(answer: Answering, greeting: FakeAnswer = GREETED): Promise<FakeCore> {
  const folder = mkdtempSync(path.join(socketSafeBase(), "fc-"));
  chmodSync(folder, 0o700);
  const socket = path.join(folder, "s");
  const served: Served = { answer, greeting, calls: [], greetings: [] };
  const open: Socket[] = [];
  const server = createServer((connection) => serve(served, connection, open));
  server.listen(socket);
  await once(server, "listening");
  return { socket, folder, calls: served.calls, greetings: served.greetings, connections: () => open.length, stop: async () => stop(server, open, folder) };
}

function stop(server: Server, open: readonly Socket[], folder: string): void {
  for (const connection of open) connection.destroy();
  server.close();
  rmSync(folder, { recursive: true, force: true });
}

function serve(served: Served, connection: Socket, open: Socket[]): void {
  open.push(connection);
  connection.on("error", () => {});
  createInterface({ input: connection }).on("line", (line) => take(served, connection, line));
}

function take({ answer, greeting, calls, greetings }: Served, connection: Socket, line: string): void {
  const call = JSON.parse(line) as Parameters<Answering>[0];
  const isGreeting = call.method === "hello";
  (isGreeting ? greetings : calls).push(call);
  reply(connection, call.id, isGreeting ? greeting : answer(call));
}

/** Write `answer` to the call `id` on `connection`, or do what it says instead. */
function reply(connection: Socket, id: number, answer: FakeAnswer): void {
  if ("silent" in answer) return;
  if ("hangUp" in answer) return void connection.destroy();
  if ("chunks" in answer) return writeInTurn(connection, answer.chunks(id));
  const body = "kind" in answer ? { error: { code: REFUSED, message: "no", data: { kind: answer.kind } } } : { result: answer.result };
  connection.write(`${JSON.stringify({ jsonrpc: "2.0", id, ...body })}\n`);
}

/** Write `chunks` to `connection`, each in its own turn of the loop, so that each arrives on its own. */
function writeInTurn(connection: Socket, chunks: readonly (string | Uint8Array)[]): void {
  const [first, ...rest] = chunks;
  if (first === undefined) return;
  connection.write(first);
  setTimeout(() => writeInTurn(connection, rest), 20);
}
