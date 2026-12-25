// @ts-check
/**
 * module: a program a test's fake started (HEY-70)
 */
import { EventEmitter } from "node:events";
import { readFileSync, statSync } from "node:fs";
import { PassThrough, Writable } from "node:stream";

type Played = Readonly<{ path: string; mode: number; bytes: string }>;

let nextPid = 5000;

export class Started extends EventEmitter {
  readonly pid = nextPid++;
  readonly program: string;
  readonly args: readonly string[];
  /** What was written to it. */
  readonly input: Buffer[] = [];
  /** What ffmpeg records is written here. */
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly stdin: Writable;
  /** The mode of the file it was given to play and what that held, read as it started. */
  readonly played: Played | undefined;
  #ended = false;
  readonly #forget: (pid: number) => void;

  constructor(program: string, commandArguments: readonly string[], forget: (pid: number) => void) {
    super();
    this.program = program;
    this.args = commandArguments;
    this.#forget = forget;
    this.played = playedFile(commandArguments.at(-1));
    this.stdin = new Writable({ write: (chunk, _encoding, done) => { this.input.push(chunk as Buffer); done(); } });
  }

  kill(): boolean {
    this.end(null);
    return true;
  }

  end(status: number | null): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#forget(this.pid);
    this.stdout.end();
    this.stdin.destroy();
    setImmediate(() => this.emit("close", status));
  }

  /** As Node does for a program that could not start: the error, and its output ends. */
  failToStart(): void {
    setImmediate(() => {
      this.emit("error", Object.assign(new Error(`spawn ${this.program} ENOENT`), { code: "ENOENT" }));
      this.stdout.end();
    });
  }
}

function playedFile(path: string | undefined): Played | undefined {
  if (path === undefined || !path.endsWith(".wav")) return undefined;
  return { path, mode: statSync(path).mode & 0o777, bytes: readFileSync(path, "utf8") };
}
