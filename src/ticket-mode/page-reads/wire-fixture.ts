// @ts-check
import { mkdtempSync, rmSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";

/** A request line, as `httpForward` starts each request it writes. */
const REQUEST_LINE = /^(?:GET|POST) \S+ HTTP\/1\.1\r$/gm;

/** A socket that passes everything on to another, as an SSH tunnel does, and counts it. */
export type Wire = Readonly<{
  /** The socket to reach the far end through. */
  socket: string;
  /** How many requests have been sent through it. */
  requests: () => number;
  /** How many bytes have come back through it, headers included. */
  received: () => number;
  close: () => Promise<void>;
}>;

/** What a wire has passed on so far, and the sockets it holds open. */
type Passed = { requests: number; received: number; readonly open: Set<Socket> };

/**
 * Relay to the instance listening on `far`, counting the requests and the bytes. The socket is in a short directory, since a socket's path is cut near 104 bytes.
 * @param far the socket the instance listens on
 */
export async function countingWire(far: string): Promise<Wire> {
  const passed: Passed = { requests: 0, received: 0, open: new Set() };
  const server = createServer((near) => relay(near, far, passed));
  const dir = mkdtempSync("/tmp/ao-wire-");
  const socket = join(dir, "s");
  await new Promise<void>((done) => server.listen(socket, done));
  server.unref();
  return { socket, requests: () => passed.requests, received: () => passed.received, close: () => closed(server, dir, passed) };
}

/**
 * Ends every connection through the wire, then the wire.
 * @param server what listens on the wire's socket
 * @param dir the directory of that socket
 * @param passed the wire's open sockets
 */
function closed(server: Server, dir: string, passed: Passed): Promise<void> {
  for (const each of passed.open) each.destroy();
  return new Promise((done) => server.close(() => { rmSync(dir, { recursive: true, force: true }); done(); }));
}

/**
 * One connection through the wire: both ways, counted as it passes.
 * @param near the connection made to the wire
 * @param far the socket the instance listens on
 * @param passed the wire's counts and its open sockets
 */
function relay(near: Socket, far: string, passed: Passed): void {
  const onward = connect(far);
  const end = () => { near.destroy(); onward.destroy(); };
  for (const each of [near, onward]) held(each, passed.open).on("error", end);
  near.on("data", (chunk: Buffer) => count(passed, "requests", chunk.toString("latin1").match(REQUEST_LINE)?.length ?? 0));
  onward.on("data", (chunk: Buffer) => count(passed, "received", chunk.length));
  near.pipe(onward);
  onward.pipe(near);
}

/**
 * Keeps a socket among the open ones until it closes.
 * @param socket one side of a connection
 * @param open the sockets to close with the wire
 */
function held(socket: Socket, open: Set<Socket>): Socket {
  open.add(socket);
  socket.unref();
  return socket.on("close", () => open.delete(socket));
}

/**
 * Adds to one of the wire's counts.
 * @param passed the counts
 * @param of which count
 * @param more how much
 */
function count(passed: Passed, of: "requests" | "received", more: number): void {
  Object.assign(passed, { [of]: passed[of] + more });
}
