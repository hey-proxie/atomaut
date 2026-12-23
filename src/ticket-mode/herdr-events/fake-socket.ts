// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a Unix socket in a temporary folder; nothing is spawned
// @ts-check
/** A herdr's event socket for the tests (HEY-281), speaking the lines a scratch herdr 0.9.3 answered: a status change spells its name with a dot, and the session's own events with underscores. */
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tmpDir } from "../../lib/tmp-fixture.ts";

/** herdr's line for the agent of `pane` changing to `status`. */
export const statusLine = (pane: string, status: string): object => ({ data: { agent: "claude", agent_status: status, pane_id: pane, workspace_id: pane.split(":")[0] }, event: "pane.agent_status_changed" });

/** herdr's line for the process of `pane` exiting. */
export const exitedLine = (pane: string): object => ({ data: { pane_id: pane, workspace_id: pane.split(":")[0], type: "pane_exited" }, event: "pane_exited" });

/** herdr's line for `pane` closing. */
export const closedLine = (pane: string): object => ({ data: { pane_id: pane, workspace_id: pane.split(":")[0], type: "pane_closed" }, event: "pane_closed" });

/** herdr's line for `pane` being made. */
export const createdLine = (pane: string): object => ({ data: { pane: { pane_id: pane, agent_status: "unknown" }, type: "pane_created" }, event: "pane_created" });

type Asked = Readonly<{ method: string; params: { subscriptions?: { pane_id?: string }[] } }>;

/** Linux's longest Unix socket path, in bytes. */
const SOCKET_PATH_MAX = 107;

/** The system's temporary directory, or `/tmp` when a socket under it would be too long a path: a run's private `TMPDIR` is long already. */
function socketRoot(): string {
  return Buffer.byteLength(join(tmpdir(), "hs-XXXXXX", "h.sock")) <= SOCKET_PATH_MAX ? tmpdir() : "/tmp";
}

/** A herdr listening on a socket of its own: it lists its panes, takes a subscription as herdr does, and sends what a test emits to every open subscription. */
class FakeHerdr {
  readonly path = join(tmpDir("hs-", socketRoot()), "h.sock");
  readonly subscribed: { socket: Socket; panes: string[] }[] = [];
  /** How many subscriptions are refused with `pane_not_found` before one is taken. */
  readonly refusing = { left: 0 };
  readonly panes: string[];
  private readonly open = new Set<Socket>();
  private server: Server | undefined;

  constructor(panes: string[]) {
    this.panes = panes;
  }

  listen(): Promise<void> {
    const server = createServer((socket) => this.accept(socket));
    this.server = server;
    return new Promise((done, failed) => void server.once("error", failed).listen(this.path, done));
  }

  /** herdr goes away: every connection closes, and nothing listens until {@link FakeHerdr.listen} again. */
  down(): Promise<void> {
    return new Promise((done) => {
      this.server?.close(() => done());
      for (const socket of this.open) socket.destroy();
    });
  }

  emit(line: object): void {
    for (const { socket } of this.live()) write(socket, line);
  }

  live() {
    return this.subscribed.filter(({ socket }) => !socket.destroyed && !socket.writableEnded);
  }

  private accept(socket: Socket): void {
    this.open.add(socket);
    socket.on("close", () => this.open.delete(socket));
    socket.on("error", () => {});
    socket.once("data", (chunk) => this.answer(socket, JSON.parse(String(chunk)) as Asked));
  }

  private answer(socket: Socket, { method, params }: Asked): void {
    if (method === "pane.list") return this.last(socket, { id: method, result: { type: "pane_list", panes: this.panes.map((pane_id) => ({ pane_id })) } });
    if (this.refusing.left > 0) return this.refuse(socket, method);
    this.subscribed.push({ socket, panes: (params.subscriptions ?? []).flatMap(({ pane_id }) => (pane_id === undefined ? [] : [pane_id])) });
    write(socket, { id: method, result: { type: "subscription_started" } });
  }

  private refuse(socket: Socket, method: string): void {
    this.refusing.left -= 1;
    this.last(socket, { id: method, error: { code: "pane_not_found", message: "pane w9:p9 not found" } });
  }

  private last(socket: Socket, line: object): void {
    socket.end(`${JSON.stringify(line)}\n`);
  }
}

/** Writes `line` to `socket` as herdr writes one. */
const write = (socket: Socket, line: object): void => void socket.write(`${JSON.stringify(line)}\n`);

/** A fake herdr with `panes`, listening. */
export async function fakeSocket(panes: string[]): Promise<FakeHerdr> {
  const herdr = new FakeHerdr(panes);
  await herdr.listen();
  return herdr;
}

/** Resolves once `ready` answers true, or rejects after `ms` naming `what`, which is how a test says within how long. */
export async function within(ms: number, what: string, ready: () => boolean): Promise<void> {
  const deadline = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error(`${what} did not happen within ${ms} ms`);
    await new Promise((done) => setTimeout(done, 10));
  }
}
