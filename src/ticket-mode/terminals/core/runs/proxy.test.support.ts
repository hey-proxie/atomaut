/** A socket in front of the real core's that can refuse a start, lose its answer and be cut (HEY-698). */
import { once } from "node:events";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import path from "node:path";
import { createInterface } from "node:readline";

import { socketSafeBase } from "../../../../../scripts/herdr-core/scratch.ts";
import type { Message, Proxy, Relayed, Through } from "./real-core.test.support.types.ts";

const REFUSED = -32_000;

/** Listen in a folder only the user writes to, and pass every line on to and from `target`. */
export async function proxyOf(target: string): Promise<Proxy> {
  const folder = mkdtempSync(path.join(socketSafeBase(), "hc-px-"));
  chmodSync(folder, 0o700);
  const socket = path.join(folder, "s");
  const relayed: Relayed = { run: null, open: new Set(), lost: 0 };
  const server = createServer((client) => relay(relayed, client, createConnection(target)));
  server.listen(socket);
  await once(server, "listening");
  return { socket, onNextRun: (what) => { Object.assign(relayed, { run: what }); }, lost: () => relayed.lost, cut: () => cut(server, relayed, folder) };
}

function cut(server: Server, { open }: Relayed, folder: string): void {
  server.close();
  for (const connection of open) connection.destroy();
  rmSync(folder, { recursive: true, force: true });
}

function relay(relayed: Relayed, client: Socket, core: Socket): void {
  const through: Through = { client, core, lostId: null };
  for (const side of [client, core]) join(relayed, through, side);
  createInterface({ input: client }).on("line", (line) => toCore(relayed, through, line));
  createInterface({ input: core }).on("line", (line) => toClient(relayed, through, line));
}

/** One end, `side`, closing closes both the `client` and the `core` of its connection, and `open` remembers it. */
function join({ open }: Relayed, { client, core }: Through, side: Socket): void {
  open.add(side);
  side.on("error", () => {});
  side.on("close", () => {
    client.destroy();
    core.destroy();
  });
}

/** Pass `line` on to the core of `through`, unless it is the start that `relayed` was told to refuse or to lose. */
function toCore(relayed: Relayed, through: Through, line: string): void {
  const { id, method } = JSON.parse(line) as Message;
  const what = method === "terminal.run" ? relayed.run : null;
  if (what !== null) Object.assign(relayed, { run: null });
  if (what === "refuse") return void through.client.write(`${JSON.stringify({ jsonrpc: "2.0", id, error: { code: REFUSED, message: "no", data: { kind: "spawn_failed" } } })}\n`);
  if (what === "lose-request") return void through.client.destroy();
  if (what === "lose-answer") Object.assign(through, { lostId: id ?? null });
  through.core.write(`${line}\n`);
}

/** Pass `line` on to the client of `through`, unless it is the answer to be lost, which `relayed` counts. */
function toClient(relayed: Relayed, through: Through, line: string): void {
  const { id } = JSON.parse(line) as Message;
  if (id !== undefined && id === through.lostId) return lose(relayed, through);
  through.client.write(`${line}\n`);
}

function lose(relayed: Relayed, { client }: Through): void {
  Object.assign(relayed, { lost: relayed.lost + 1 });
  client.destroy();
}
