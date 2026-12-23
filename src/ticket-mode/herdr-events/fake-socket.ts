// @ts-check
// no-token: none -- a Unix socket in a temporary folder; nothing is spawned
// module: a herdr's event socket for the tests (HEY-281), speaking the lines a scratch herdr 0.9.3 answered
import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import { tmpDir } from "../../lib/tmp-fixture.ts";

/** Event lines as herdr 0.9.3 wrote them in a scratch session: a status change spells its name with a dot, and the session's own events with underscores. */
export const statusLine = (pane: string, status: string): object => ({ data: { agent: "claude", agent_status: status, pane_id: pane, workspace_id: pane.split(":")[0] }, event: "pane.agent_status_changed" });
export const exitedLine = (pane: string): object => ({ data: { pane_id: pane, workspace_id: pane.split(":")[0], type: "pane_exited" }, event: "pane_exited" });
export const closedLine = (pane: string): object => ({ data: { pane_id: pane, workspace_id: pane.split(":")[0], type: "pane_closed" }, event: "pane_closed" });
export const createdLine = (pane: string): object => ({ data: { pane: { pane_id: pane, agent_status: "unknown" }, type: "pane_created" }, event: "pane_created" });

type Asked = Readonly<{ method: string; params: { subscriptions?: { type: string; pane_id?: string }[] } }>;

/** A herdr listening on a socket of its own: it lists `panes`, takes a subscription as herdr does, and sends what a test emits to every open subscription. */
export async function fakeSocket(panes: string[]) {
  const path = join(tmpDir("herdr-socket-"), "h.sock");
  const open = new Set<Socket>();
  const subscribed: { socket: Socket; panes: string[] }[] = [];
  /** How many subscriptions are refused with `pane_not_found` before one is taken. */
  const refusing = { left: 0 };
  const write = (socket: Socket, line: object): void => void socket.write(`${JSON.stringify(line)}\n`);
  const answer = (socket: Socket, { method, params }: Asked): void => {
    if (method === "pane.list") return void socket.end(`${JSON.stringify({ id: method, result: { type: "pane_list", panes: panes.map((pane_id) => ({ pane_id })) } })}\n`);
    if (refusing.left > 0) {
      refusing.left -= 1;
      return void socket.end(`${JSON.stringify({ id: method, error: { code: "pane_not_found", message: "pane w9:p9 not found" } })}\n`);
    }
    subscribed.push({ socket, panes: (params.subscriptions ?? []).flatMap(({ pane_id }) => (pane_id === undefined ? [] : [pane_id])) });
    write(socket, { id: method, result: { type: "subscription_started" } });
  };
  const server = createServer((socket) => {
    open.add(socket);
    socket.on("close", () => open.delete(socket));
    socket.on("error", () => {});
    socket.once("data", (chunk) => answer(socket, JSON.parse(String(chunk)) as Asked));
  });
  const listen = (): Promise<void> => new Promise((done) => server.listen(path, done));
  await listen();
  /** herdr goes away: every connection closes, and nothing listens until {@link listen} again. */
  const down = (): Promise<void> => new Promise((done) => {
    server.close(() => done());
    for (const socket of open) socket.destroy();
  });
  const live = () => subscribed.filter(({ socket }) => !socket.destroyed && !socket.writableEnded);
  const emit = (line: object): void => live().forEach(({ socket }) => write(socket, line));
  return { path, panes, subscribed, refusing, live, emit, down, listen };
}

/** Resolves once `ready` answers true, or rejects after `ms`, which is how a test says within how long. */
export async function within(ms: number, what: string, ready: () => boolean): Promise<void> {
  const deadline = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error(`${what} did not happen within ${ms} ms`);
    await new Promise((done) => setTimeout(done, 10));
  }
}
