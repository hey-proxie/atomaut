import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { PullListener } from "../../../src/plugins/contracts/code-host.types.ts";

/** Starts `gh` with its output piped. */
export type ListenSpawn = (file: string, args: readonly string[], env: NodeJS.ProcessEnv) => ListenedChild;

/** What the listener needs of the process it starts. */
export type ListenedChild = Readonly<{
  stdout: NodeJS.ReadableStream;
  stderr: NodeJS.ReadableStream;
  once(event: "error", handler: (error: Error) => void): unknown;
  once(event: "close", handler: (status: number | null) => void): unknown;
  kill(signal: "SIGTERM"): unknown;
}>;

export type ListenDeps = Readonly<{
  env: Readonly<Record<string, string | undefined>>;
  /** The board's state directory, where the wrapper keeps the listeners' slots. */
  stateDir: string;
  /** Counts the `gh` call started. */
  count: (args: readonly string[]) => void;
  spawn?: ListenSpawn;
}>;

/** The five kinds GitHub offers for a pull request. */
const EVENTS = ["review.submitted", "state.changed", "head.changed", "merge_conflict", "check_suite.status.changed"].map((kind) => `com.github.pull_request.${kind}.v1`);
const STATE_EVENT = "com.github.pull_request.state.changed.v1";
/** How `gh` begins the line that says its stream is attached. */
const ATTACHED = "Listening for events";
/** How `gh` begins the lines that say how listening goes, which are no reason it failed. */
const PROGRESS = [ATTACHED, "Changes made", "Event stream", "Subscription not found, creating", "Subscription expired, creating"];
/** More slots than the board ever has listeners. */
const LISTENER_SLOTS = 32;
const REASON_LENGTH = 200;

const piped: ListenSpawn = (file, args, env) => spawn(file, [...args], { env, stdio: ["ignore", "pipe", "pipe"] });

/**
 * Listens to the pull request at `url`, telling `listener`, and returns what stops it. It is the one `gh` of the plugin that does not answer and end, so it is none of `gh.ts`'s runners: it prints an event a line until it is stopped, and
 * says on stderr when its stream is attached.
 * @param url the pull request's address
 * @param listener who is told
 * @param deps the environment, the state directory, the count and the spawn
 */
export function listenToPull(url: string, listener: PullListener, deps: ListenDeps): () => void {
  const args = ["event", "listen", "--resource", url, "--follow", "--event", EVENTS.join(",")];
  deps.count(args);
  const { spawn: start = piped } = deps;
  const child = start("gh", args, environmentOf(deps));
  const heard = new Heard(listener);
  heard.hear(child);
  return () => {
    heard.close();
    child.kill("SIGTERM");
  };
}

/**
 * The environment of a listener: the board's, with what keeps the identity wrapper of an org host from holding its output or other calls' slots. The wrapper takes `event listen` for a write, so it would hold stderr back until the call ends, to
 * queue a refused one, and keep one of the installation's few in-flight slots while the call runs: no listener would be heard to attach, and a handful of them would stop every other `gh` call. So its queue is off and listeners have slots of their own.
 * @param deps the board's environment and state directory
 * @param deps.env the board's environment
 * @param deps.stateDir the board's state directory
 */
function environmentOf({ env, stateDir }: ListenDeps): NodeJS.ProcessEnv {
  return { ...process.env, ...env, A11Y_GH_QUEUE: "off", A11Y_GH_PACE_DIR: join(stateDir, "gh-listen-pace"), A11Y_GH_PACE_INFLIGHT: String(LISTENER_SLOTS) };
}

/** What one listener has heard of its `gh`: whether listening is over, and the first line since the last attach that may say why. */
class Heard {
  private isOver = false;
  private error = "";
  private readonly listener: PullListener;

  /** A listener not heard from yet, which tells `listener`. */
  constructor(listener: PullListener) {
    this.listener = listener;
  }

  /** Tells the listener what `child` prints, and that it failed when it ends without being stopped. A spawn that found no file descriptor free has no pipes, and says why by `error` on the next tick. */
  hear(child: ListenedChild): void {
    child.once("error", (error) => this.fail(error.message));
    child.once("close", (status) => this.fail(this.error || `gh event listen ended with status ${status}`));
    if (!child.stdout || !child.stderr) return;
    createInterface({ input: child.stdout }).on("line", (line) => this.printed(line));
    createInterface({ input: child.stderr }).on("line", (line) => this.said(line));
  }

  /** Takes a `line` of stdout, an event. */
  private printed(line: string): void {
    const what = changeOf(line);
    if (what !== null && !this.isOver) this.listener.changed(what);
  }

  /** Takes a `line` of stderr, which says how listening goes. */
  private said(line: string): void {
    if (this.isOver) return;
    if (line.startsWith(ATTACHED)) this.attached();
    else if (this.error === "" && !PROGRESS.some((progress) => line.startsWith(progress))) this.error = line.trim();
  }

  /** The stream is attached: what went before is no reason. */
  private attached(): void {
    this.error = "";
    this.listener.attached();
  }

  /** Listening is over for `reason`. */
  private fail(reason: string): void {
    if (this.isOver) return;
    this.close();
    this.listener.failed(reason.slice(0, REASON_LENGTH));
  }

  /** Nothing more is told. */
  close(): void {
    this.isOver = true;
  }
}

/**
 * What the printed `line` says changed, or null for a line that is no event. PURE.
 * @param line a CloudEvent as one line of JSON
 */
function changeOf(line: string): "state" | "pull" | null {
  try {
    return changeOfType((JSON.parse(line) as { type?: unknown }).type);
  } catch {
    return null;
  }
}

/**
 * What an event of `type` changed, or null for none. PURE.
 * @param type a CloudEvent's type
 */
function changeOfType(type: unknown): "state" | "pull" | null {
  if (typeof type !== "string") return null;
  return type === STATE_EVENT ? "state" : "pull";
}
