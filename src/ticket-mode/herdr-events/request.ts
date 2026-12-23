// @ts-check
/** One request to herdr's socket, which takes one JSON request a line, on a connection of its own (HEY-281). The connection stays open after the answer, and each later event on it is heard. */
import { connect, type Socket } from "node:net";

/** How long herdr is given to answer a request, in ms. */
const ANSWER_MS = 10_000;

/** One line of herdr's answer or event stream, as far as it is read. */
export type Line = Readonly<{ event?: string; data?: { agent_status?: string }; result?: { panes?: { pane_id: string }[] }; error?: { code?: string; message?: string } }>;

/** An answered connection, still open. */
export type Connection = Readonly<{ socket: Socket; answer: Line }>;

/** What is asked of the herdr at `path`, who hears its events, and who holds the connection: `opened` is told of it, and `close` ends it when the request fails. */
export type Request = Readonly<{ path: string; method: string; params: object; heard: (line: Line) => void; opened: (socket: Socket) => void; close: (socket: Socket) => void }>;

/** How a request's promise is settled. */
type Settle = Readonly<{ resolve: (connection: Connection) => void; reject: (err: Error) => void }>;

/** What takes a request off a connection once it is answered, or fails it. */
type Waiting = Readonly<{ fail: (err: Error) => void; ended: () => void }>;

/** herdr's refusal of a request. */
export class Refused extends Error {
  readonly code: string | undefined;

  constructor(error: NonNullable<Line["error"]>) {
    super(error.message ?? error.code ?? "herdr refused the request");
    this.code = error.code;
  }
}

/** Sends `asked` and answers it with herdr's first line. */
export function request(asked: Request): Promise<Connection> {
  const socket = connect(asked.path);
  socket.unref();
  asked.opened(socket);
  return new Promise((resolve, reject) => {
    awaitAnswer(socket, asked, { resolve, reject });
    socket.write(`${JSON.stringify({ id: asked.method, method: asked.method, params: asked.params })}\n`);
  });
}

/** Settles `settle` with what comes back on `socket` for `asked`: an answer, a refusal, an end or silence. */
function awaitAnswer(socket: Socket, asked: Request, settle: Settle): void {
  const fail = (err: Error): void => {
    asked.close(socket);
    settle.reject(err);
  };
  const ended = (): void => fail(new Error(`herdr closed the connection on ${asked.method}`));
  socket.setTimeout(ANSWER_MS, () => fail(new Error(`herdr did not answer ${asked.method}`)));
  socket.on("error", fail).once("close", ended);
  readAnswer(socket, asked.heard, { fail, answered: (answer) => settle.resolve(keptOpen(socket, { fail, ended }, answer)) });
}

/**
 * The connection `socket` after its `answer`, no longer `waiting`. An error is still listened for: it is followed by `close`, and unheard it would end the process.
 */
function keptOpen(socket: Socket, waiting: Waiting, answer: Line): Connection {
  socket.setTimeout(0);
  socket.off("close", waiting.ended).off("error", waiting.fail).on("error", () => {});
  return { socket, answer };
}

/** Gives each event on `socket` to `heard`, and the first other line to `to`. A refusal after the answer ends the connection, so a subscription under way is dropped and made again like any other. */
function readAnswer(socket: Socket, heard: Request["heard"], to: Readonly<{ fail: (err: Error) => void; answered: (line: Line) => void }>): void {
  let isAnswered = false;
  onLines(socket, (line) => {
    if (line.event !== undefined) return heard(line);
    if (line.error !== undefined) return isAnswered ? void socket.destroy() : to.fail(new Refused(line.error));
    isAnswered = true;
    to.answered(line);
  });
}

/** Gives each whole line herdr writes on `socket` to `read`, parsed. A line that is not JSON is dropped: it says nothing. */
function onLines(socket: Socket, read: (line: Line) => void): void {
  let held = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk) => {
    const parts = (held + String(chunk)).split("\n");
    held = parts.pop() ?? "";
    parts.map(parsed).filter((line) => line !== null).forEach(read);
  });
}

/** `text` as a line of herdr's, or null when it is not JSON. PURE. */
function parsed(text: string): Line | null {
  try {
    return JSON.parse(text) as Line;
  } catch {
    return null;
  }
}
