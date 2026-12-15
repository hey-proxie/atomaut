// @ts-check
/**
 * module: one play under way at a test's fake voice helper (HEY-72)
 */
import type { Socket } from "node:net";

/** What a play needs to run: the bytes that came with its request, whether it is a sound file, how long it lasts and what to tell when it ends (the PCM it was given, or null for a file). */
export type SoundOptions = Readonly<{ rest: Buffer; isFile: boolean; playMs: number; onEnd: (heard: Buffer | null) => void }>;

/** One play under way at the fake helper: it ends `done` after `playMs` once its request (a file) or its stream (the client's half-close) is complete, or `stopped` when it is stopped or its client goes. */
export class Sound {
  readonly #connection: Socket;
  readonly #options: SoundOptions;
  readonly #received: Buffer[];
  #timer: NodeJS.Timeout | undefined;
  #isOver = false;

  constructor(connection: Socket, options: SoundOptions) {
    this.#connection = connection;
    this.#options = options;
    this.#received = [options.rest];
    connection.on("data", (chunk: Buffer) => this.#received.push(chunk));
    connection.on("close", () => { this.end("stopped"); });
    if (options.isFile) this.#start();
    else connection.on("end", () => { this.#start(); });
  }

  /** Ends the play with `how`, once. */
  end(how: "done" | "stopped"): void {
    if (this.#isOver) return;
    this.#isOver = true;
    clearTimeout(this.#timer);
    this.#options.onEnd(this.#options.isFile ? null : Buffer.concat(this.#received));
    this.#connection.end(`${JSON.stringify({ end: how })}\n`);
  }

  /** Starts the clock of a play that is complete. A play that has already ended (its client went, and its half-close arrived after) starts none: a timer of 2^31 ms would keep the process alive. */
  #start(): void {
    if (this.#isOver) return;
    const { playMs } = this.#options;
    this.#timer = setTimeout(() => { this.end("done"); }, playMs === Infinity ? 2 ** 31 - 1 : playMs);
  }
}
