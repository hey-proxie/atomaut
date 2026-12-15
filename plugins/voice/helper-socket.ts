// @ts-check
/**
 * module: the connections to the voice helper's socket: one request line, then raw audio one way or the other (HEY-72)
 *
 * A connection is half-open on purpose: a play ends its request by half-closing, and the helper's answer still comes back. Cutting a connection is `destroy`.
 */
import { once } from "node:events";
import { connect, type Socket } from "node:net";

import { reasonOf } from "./reason.ts";

export type Request = Readonly<Record<string, unknown>>;
export type PlayEnd = "done" | "stopped";

/** One play: its `request` line, the raw PCM `audio` that follows it (none for a sound file), the `signal` that cuts it, and `onPlaying`, called once the helper has the request. */
export type Play = Readonly<{ request: Request; audio: AsyncIterable<Uint8Array> | null; signal: AbortSignal; onPlaying?: () => void }>;

const lineOf = (request: Request): string => `${JSON.stringify(request)}\n`;

/** A connection to `path`; null when nobody listens there (no file, or a file of a helper that is gone). */
export function tryConnect(path: string): Promise<Socket | null> {
  return new Promise((resolve, reject) => {
    const socket = connect({ path, allowHalfOpen: true });
    socket.once("connect", () => { socket.removeAllListeners("error"); resolve(socket); });
    socket.once("error", (error: NodeJS.ErrnoException) => { socket.destroy(); settleConnect(error, resolve, reject); });
  });
}

/** Settles a connection that failed with `error`: `resolve` null for the two errors that say nobody listens, and `reject` with any other. */
function settleConnect(error: NodeJS.ErrnoException, resolve: (none: null) => void, reject: (error: Error) => void): void {
  if (error.code === "ENOENT" || error.code === "ECONNREFUSED") resolve(null);
  else reject(error);
}

/** Sends `request` on `socket`, answers the one line the helper sends back, and closes the socket. */
export async function askOn(socket: Socket, request: Request): Promise<unknown> {
  try {
    socket.write(lineOf(request));
    return JSON.parse(await readLine(socket)) as unknown;
  } finally {
    socket.destroy();
  }
}

/** The microphone `device` (the plugin's `inputDevice`) on `socket` as chunks of PCM, after the `capture` request, until `signal` aborts or the helper closes the stream. */
export async function* streamOf(socket: Socket, signal: AbortSignal, device: string): AsyncGenerator<Buffer> {
  const release = cutWith(socket, signal);
  try {
    socket.write(lineOf({ op: "capture", device }));
    for await (const chunk of socket) yield chunk as Buffer;
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    release();
  }
}

/** Plays `play` on `socket` and answers how it ended. A play cut by its signal ends as `stopped`, and `afterCut` is run, so that the helper is told to stop what it holds. */
export async function playOn(socket: Socket, play: Play, afterCut: () => void): Promise<PlayEnd> {
  const release = cutWith(socket, play.signal, afterCut);
  try {
    return await requestPlay(socket, play);
  } catch (error) {
    if (play.signal.aborted) return "stopped";
    throw error;
  } finally {
    release();
  }
}

/** Sends the `request` of a play on `socket`, and its `audio` as it comes, telling `onPlaying` once the helper has the request; answers when the helper says the sound ended. */
async function requestPlay(socket: Socket, { request, audio, onPlaying }: Play): Promise<PlayEnd> {
  socket.write(lineOf(request));
  onPlaying?.();
  const answered = readLine(socket);
  if (audio !== null) sendAudio(socket, audio);
  return endOf(await answered);
}

/** Cuts `socket` when `signal` aborts, and runs `afterwards`. The returned function forgets the signal and closes the socket. */
function cutWith(socket: Socket, signal: AbortSignal, afterwards: () => void = () => undefined): () => void {
  const cut = () => { socket.destroy(); afterwards(); };
  signal.addEventListener("abort", cut, { once: true });
  if (signal.aborted) cut();
  return () => {
    signal.removeEventListener("abort", cut);
    socket.destroy();
  };
}

/** Writes `audio` to `socket` as it comes, then half-closes it. A socket that is cut while it waits to drain ends the writing, and so lets go of `audio`. A failure destroys the socket, which the answer being read then reports; one after the helper has answered is its stopping. */
function sendAudio(socket: Socket, audio: AsyncIterable<Uint8Array>): void {
  void writeAll(socket, audio).catch((error: unknown) => { socket.destroy(error instanceof Error ? error : new Error(reasonOf(error))); });
}

async function writeAll(socket: Socket, audio: AsyncIterable<Uint8Array>): Promise<void> {
  for await (const chunk of audio) {
    if (socket.destroyed) return;
    if (!socket.write(chunk)) await Promise.race([once(socket, "drain"), once(socket, "close")]);
  }
  socket.end();
}

/** How a play ended, from the helper's line `answer`. */
function endOf(answer: string): PlayEnd {
  const { end } = JSON.parse(answer) as { end?: unknown };
  if (end === "done" || end === "stopped") return end;
  throw new Error(`the voice helper answered a play with ${answer}`);
}

/** The first line `socket` sends. Rejects when it closes without one. */
export function readLine(socket: Socket): Promise<string> {
  return new Promise((resolve, reject) => { new LineReader(socket, { resolve, reject }); });
}

type Settle = Readonly<{ resolve: (line: string) => void; reject: (error: Error) => void }>;

/** Listens to a socket until its first line, or its end, and then lets go of it. */
class LineReader {
  readonly #socket: Socket;
  readonly #settle: Settle;
  #text = "";

  readonly #onData = (chunk: Buffer): void => {
    this.#text += chunk.toString("utf8");
    const end = this.#text.indexOf("\n");
    if (end >= 0) this.#finish(() => { this.#settle.resolve(this.#text.slice(0, end)); });
  };

  readonly #onClose = (): void => {
    this.#finish(() => { this.#settle.reject(new Error("the voice helper closed the connection without answering")); });
  };

  readonly #onError = (error: Error): void => {
    this.#finish(() => { this.#settle.reject(error); });
  };

  constructor(socket: Socket, settle: Settle) {
    this.#socket = socket;
    this.#settle = settle;
    socket.on("data", this.#onData).on("close", this.#onClose).on("error", this.#onError);
  }

  #finish(settle: () => void): void {
    this.#socket.off("data", this.#onData).off("close", this.#onClose).off("error", this.#onError);
    settle();
  }
}
