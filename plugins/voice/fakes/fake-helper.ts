// @ts-check
/**
 * module: a voice helper that exists only in a test: a real Unix socket server in the test's own directory, which records each request and serves what the test scripts (HEY-72)
 *
 * It speaks the protocol of `helper-client.ts` and plays nothing: a `play-file`, or a `play` once the client has half-closed, is "heard" for `playMs`, then answers `done`; a `stop` or a closed connection answers `stopped`.
 * `start` is what `open` does for the real one, so a test hooks it to the fake `open` program.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach } from "node:test";

import { HELPER_PROTOCOL_VERSION, HelperClient, helperSocketAt } from "../helper-link/helper-client.ts";
import { realSleep } from "../seams.ts";
import type { DirectoryRemover, FakeHelperOptions, Request } from "./fake-helper.types.ts";
import { Sound } from "./fake-helper-sound.ts";
import { FakeProcesses } from "./fake-processes.ts";

/** The helpers started and not yet quit: the hook below quits them after each test, since an `after` registered inside a test never runs under rstest. */
const running = new Set<FakeHelper>();
/** The directories `shortDirectory` made and the removal has not yet taken. A plugin may not import core's `temporary-fixture.ts` at run time, so this is its own small copy of that registry. */
const directories = new Set<string>();
/** `rmSync`'s own retries, for an error it sees. A late writer in the tree is not always seen: `rmSync` can return normally and leave the directory, which `assertGone` covers. */
const RETRIES = { maxRetries: 5, retryDelay: 100 };

/** Removes every directory in `made` (the ones `shortDirectory` made), trying each whatever the one before did; the ones that could not go stay in `made` and are named in the error, which the hook below throws after each test. A test passes its own `remove` to make a removal fail. */
export function removeDirectories(made: Set<string>, remove: DirectoryRemover = removeTree): void {
  const failures: string[] = [];
  for (const directory of made) {
    try {
      removeOne(directory, remove);
      made.delete(directory);
    } catch (error) {
      failures.push(`${directory}: ${(error as NodeJS.ErrnoException).code ?? String(error)}`);
    }
  }
  if (failures.length > 0) throw new Error(`fake-helper: could not remove ${failures.length} test director${failures.length === 1 ? "y" : "ies"}: ${failures.join("; ")}`);
}

function removeTree(directory: string): void {
  rmSync(directory, { recursive: true, force: true, ...RETRIES });
}

function removeOne(directory: string, remove: DirectoryRemover): void {
  remove(directory);
  assertGone(directory);
}

/** Throws when `directory` outlived its removal. */
function assertGone(directory: string): void {
  const left = entriesLeft(directory);
  if (left) throw new Error(`still there after its removal, ${left.length === 0 ? "empty" : `holding ${left.join(", ")}`}`);
}

/** What `directory` holds, or `undefined` when it is gone: one read, so it cannot go between a check that it exists and its listing. */
function entriesLeft(directory: string): string[] | undefined {
  try {
    return readdirSync(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

afterEach(() => {
  for (const helper of running) helper.quit();
  removeDirectories(directories);
});

export class FakeHelper {
  /** Every request received, in order. */
  readonly requests: Request[] = [];
  /** The PCM each `play` was given, in order of ending, whole once that play ended. */
  readonly heard: Buffer[] = [];
  readonly socket: string;
  readonly #options: FakeHelperOptions;
  readonly #capturing = new Set<Socket>();
  readonly #connections = new Set<Socket>();
  readonly #playing = new Set<Sound>();
  #server: Server | null = null;

  constructor(socket: string, options: FakeHelperOptions = {}) {
    this.socket = socket;
    this.#options = options;
  }

  /** Whether the server is listening. */
  get isRunning(): boolean {
    return this.#server !== null;
  }

  /** How many `capture` connections are open. */
  get captures(): number {
    return this.#capturing.size;
  }

  /** How many plays are under way. */
  get plays(): number {
    return this.#playing.size;
  }

  /** Starts listening, as the app does once `open` has started it. A second call does nothing. */
  start(): void {
    if (this.#server !== null) return;
    running.add(this);
    mkdirSync(dirname(this.socket), { recursive: true });
    rmSync(this.socket, { force: true });
    this.#server = createServer({ allowHalfOpen: true }, (connection) => { this.#connections.add(connection); connection.on("close", () => this.#connections.delete(connection)); this.#serve(connection); });
    this.#server.listen(this.socket);
  }

  /** Sends `frames` to every capture connection, as the microphone would. */
  speak(frames: Buffer): void {
    for (const connection of this.#capturing) connection.write(frames);
  }

  /** Ends the helper as it ends when idle: its connections close and its socket goes. */
  quit(): void {
    for (const sound of this.#playing) sound.end("stopped");
    for (const connection of this.#connections) connection.destroy();
    this.#capturing.clear();
    this.#server?.close();
    this.#server = null;
    running.delete(this);
    rmSync(this.socket, { force: true });
  }

  /** The requests received of operation `op`. */
  of(op: string): Request[] {
    return this.requests.filter((request) => request.op === op);
  }

  #serve(connection: Socket): void {
    connection.on("error", () => undefined);
    const request = { text: "" };
    const onData = (chunk: Buffer) => {
      request.text += chunk.toString("utf8");
      const end = request.text.indexOf("\n");
      if (end === -1) return;
      connection.off("data", onData);
      this.#handle(connection, JSON.parse(request.text.slice(0, end)) as Request, Buffer.from(request.text.slice(end + 1), "utf8"));
    };
    connection.on("data", onData);
  }

  #handle(connection: Socket, request: Request, rest: Buffer): void {
    this.requests.push(request);
    switch (request.op) {
      case "status": { connection.write(`${JSON.stringify({ version: this.#options.version ?? HELPER_PROTOCOL_VERSION, microphone: this.#options.microphone ?? "granted", playing: this.#playing.size > 0, input: this.requests.some((request) => request.op === "capture") ? this.#options.input ?? null : null })}\n`); break; }
      case "capture": { this.#capture(connection); break; }
      case "stop": { this.#stop(connection); break; }
      default: { this.#play(connection, request, rest); }
    }
  }

  #capture(connection: Socket): void {
    this.#capturing.add(connection);
    connection.on("end", () => connection.end());
    connection.on("close", () => this.#capturing.delete(connection));
  }

  #stop(connection: Socket): void {
    for (const sound of this.#playing) sound.end("stopped");
    connection.end(`${JSON.stringify({ ok: true })}\n`);
  }

  #play(connection: Socket, request: Request, rest: Buffer): void {
    const sound: Sound = new Sound(connection, {
      rest, isFile: request.op === "play-file", playMs: this.#options.playMs ?? 5,
      onEnd: (heard) => { this.#playing.delete(sound); if (heard !== null) this.heard.push(heard); },
    });
    this.#playing.add(sound);
  }
}

/** The app a test's client names: it is never run. */
export const FAKE_APP = "/Users/me/Library/Application Support/agent-org/VoiceHelper.app";

/**
 * A state folder of its own, with a helper of `options` in it that is not running until `open` starts it, as the real one is not, and a client of it. `processes` is the fake the provider should use too, so that a test can say
 * that nothing but `open` was ever started: no ffmpeg, no ffplay, no afplay.
 */
export function helperWorld(options: FakeHelperOptions = {}) {
  const stateDirectory = shortDirectory("vhw-");
  const socket = helperSocketAt(stateDirectory);
  const helper = new FakeHelper(socket, options);
  const processes = new FakeProcesses({ onStart: (child) => { if (child.program === "open") helper.start(); } });
  const client = new HelperClient({ app: FAKE_APP, socket, processes, sleep: () => realSleep(2), exists: () => true });
  return { stateDir: stateDirectory, helper, processes, client };
}

/** The longest temporary directory a socket's path can still fit under: macOS allows 103 bytes in all, and the test runner's own temporary directory can be deeper than that. */
const LONGEST_TEMPORARY_DIRECTORY = 40;

/** A new directory for a test, removed after it, named from `prefix`, short enough to hold a state folder with the helper's socket in it: the system's temporary directory, or `/tmp` when that one is too deep. */
export function shortDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir().length <= LONGEST_TEMPORARY_DIRECTORY ? tmpdir() : "/tmp", prefix));
  directories.add(directory);
  return directory;
}
