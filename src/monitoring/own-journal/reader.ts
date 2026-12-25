/**
 * This host's own failed units and repeated errors, for a board with no monitoring store (HEY-321): the answer of `child.ts`, run with a time limit and at most two at once.
 * @module
 */
import { type ChildProcessByStdio, spawn } from "node:child_process";
import { hostname } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { agentOrgHome } from "../../install/paths.ts";
import type { ErrorsAsk, ErrorsRead } from "../../ticket-mode/failure-alerts/errors.types.ts";

/** The journal of the host called `host`. */
export type OwnJournal = Readonly<{ host: string; read: (ask: ErrorsAsk) => Promise<ErrorsRead> }>;

/** Why a journal is not read, with the HTTP status that says whose turn it is. */
export class JournalRefusal extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** How long one read may take: under the 20 s the board's client waits. */
const READ_MS = 15_000;
const AT_ONCE = 2;
const CHILD = fileURLToPath(new URL("./child.ts", import.meta.url));

export type ReaderOptions = Readonly<{ host?: string; platform?: NodeJS.Platform; readMs?: number; env?: NodeJS.ProcessEnv }>;

export function journalReader({ host = hostname(), platform = process.platform, readMs = READ_MS, env = process.env }: ReaderOptions = {}): OwnJournal {
  const inTurn = atMostAtOnce(AT_ONCE);
  async function read(ask: ErrorsAsk): Promise<ErrorsRead> {
    if (platform !== "linux") throw new JournalRefusal(404, noJournal(env));
    const args = [host, JSON.stringify(ask)];
    return inTurn(() => childRead(args, { readMs, env }));
  }
  return { host, read };
}

/** The board's own reader. */
export const ownJournal: OwnJournal = journalReader();

const noJournal = (env: NodeJS.ProcessEnv): string =>
  `this host has no systemd journal: ask on the store host's board (docs/guide/monitoring.md), or read the unit log files in ${join(agentOrgHome(env), "logs")}`;

/** Runs a read unless `limit` are running already, and then refuses it. */
function atMostAtOnce(limit: number): <T>(read: () => Promise<T>) => Promise<T> {
  let running = 0;
  return async (read) => {
    if (running >= limit) throw new JournalRefusal(503, "this host's journal is already being read for two other calls: try again in a moment");
    running += 1;
    return read().finally(() => { running -= 1; });
  };
}

type Limits = Readonly<{ readMs: number; env: NodeJS.ProcessEnv }>;

/** What `child.ts` prints for `args`, run with `env`. It and its `journalctl` are one process group, killed together at `readMs`. */
async function childRead(args: readonly string[], { readMs, env }: Limits): Promise<ErrorsRead> {
  const child = spawn(process.execPath, [CHILD, ...args], { env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let late = false;
  const limit = setTimeout(() => {
    late = true;
    killGroup(child.pid);
  }, readMs);
  const { code, out, said } = await endOf(child).finally(() => clearTimeout(limit));
  if (late) throw new JournalRefusal(502, `this host's journal was not read in ${readMs / 1000} s: ask for a shorter time (--since)`);
  if (code !== 0) throw new Error(said.trim().split("\n")[0] || `the reader ended with ${code}`);
  return JSON.parse(out) as ErrorsRead;
}

/** Kills the process group of `leader`. A group that has just ended is left as it is: a throw from a timer would end the board. */
function killGroup(leader: number | undefined): void {
  try {
    if (leader !== undefined) process.kill(-leader, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

type Ended = Readonly<{ code: number | null; out: string; said: string }>;

/** The exit code of `child`, once it has ended, with all it wrote. */
export function endOf(child: ChildProcessByStdio<null, Readable, Readable>): Promise<Ended> {
  const out: string[] = [];
  const said: string[] = [];
  child.stdout?.setEncoding("utf8").on("data", (chunk: string) => out.push(chunk));
  child.stderr?.setEncoding("utf8").on("data", (chunk: string) => said.push(chunk));
  return new Promise((resolve, reject) => child.once("error", reject).once("close", (code) => resolve({ code, out: out.join(""), said: said.join("") })));
}
