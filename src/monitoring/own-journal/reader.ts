/**
 * This host's own failed units and repeated errors, for a board with no monitoring store (HEY-321): the answer of `child.ts`, run with a time limit and at most two at once.
 * @module
 */
import type { ChildProcessByStdio } from "node:child_process";
import { hostname } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

import { agentOrgHome } from "../../install/paths.ts";
import type { ExecResult } from "../../plugins/manifest/dependencies.types.ts";
import { realExecAsync } from "../../plugins/programs/real-seams.ts";
import type { ErrorsAsk, ErrorsRead } from "../../ticket-mode/failure-alerts/errors.types.ts";
import type { AtMostAtOnce, ChildEnded, ChildLimits, OwnJournal, ReaderOptions, SlotSource } from "./reader.types.ts";

/** Why a journal is not read, with the HTTP status that says whose turn it is. */
export class JournalRefusalError extends Error {
  override name = "JournalRefusalError";
  readonly status: number;
  constructor(status: number, message: string, options?: ErrorOptions) {
    super(message, options);
    this.status = status;
  }
}

/** How long one read may take: under the 20 s the board's client waits. */
const READ_MS = 15_000;
const AT_ONCE = 2;
const CHILD = fileURLToPath(new URL("child.ts", import.meta.url));

export function journalReader({ host = hostname(), platform = process.platform, readMs = READ_MS, env: environment = process.env }: ReaderOptions = {}): OwnJournal {
  const inTurn = atMostAtOnce(AT_ONCE);
  async function read(ask: ErrorsAsk): Promise<ErrorsRead> {
    if (platform !== "linux") throw new JournalRefusalError(404, noJournal(environment));
    const arguments_ = [host, JSON.stringify(ask)];
    return inTurn(() => childRead(arguments_, { readMs, env: environment }));
  }
  return { host, read };
}

/** The board's own reader. */
export const ownJournal: OwnJournal = journalReader();

const noJournal = (environment: NodeJS.ProcessEnv): string =>
  `this host has no systemd journal: ask on the store host's board (docs/guide/monitoring.md), or read the unit log files in ${join(agentOrgHome(environment), "logs")}`;

/** Runs a read unless `limit` are running already, and then refuses it. */
function atMostAtOnce(limit: number): AtMostAtOnce {
  const slots = slotsOf(limit);
  return async (read) => {
    const slot = slots.take();
    try {
      return await read();
    } finally {
      slot.release();
    }
  };
}

/**
 * The places `atMostAtOnce` hands out: at most `limit` held at once, and a refusal when they are all held.
 * @param limit the most places that may be held at once
 */
function slotsOf(limit: number): SlotSource {
  let running = 0;
  return {
    take: () => {
      if (running >= limit) throw new JournalRefusalError(503, "this host's journal is already being read for two other calls: try again in a moment");
      running += 1;
      return { release: () => { running -= 1; } };
    },
  };
}

/**
 * What `child.ts` prints for `arguments_`, run with `env` and ended at `readMs`, which ends its `journalctl` too. It is started on the program thread: starting it from the board's thread held that (HEY-660).
 */
async function childRead(arguments_: readonly string[], { readMs, env }: ChildLimits): Promise<ErrorsRead> {
  const withoutEnvironment = Object.keys(process.env).filter((name) => !Object.hasOwn(env, name));
  const ran = await realExecAsync(process.execPath, [CHILD, ...arguments_], { env: env as Record<string, string>, withoutEnv: withoutEnvironment, timeoutMs: readMs, countedByCaller: true });
  return answerOf(ran, readMs);
}

/**
 * The parsed answer of a child that ran, or the refusal or error it ended with.
 * @param ran how the child ended
 * @param ran.status its exit code
 * @param ran.stdout what it printed
 * @param ran.stderr what it said on its error stream
 * @param ran.spawnError why it was cut, when it was
 * @param readMs the time the read was allowed, in ms
 */
function answerOf({ status, stdout, stderr, spawnError }: ExecResult, readMs: number): ErrorsRead {
  if (spawnError?.includes("ETIMEDOUT")) throw new JournalRefusalError(502, `this host's journal was not read in ${readMs / 1000} s: ask for a shorter time (--since)`);
  if (status !== 0) throw new Error(stderr.trim().split("\n", 1)[0] || `the reader ended with ${status}`);
  return JSON.parse(stdout) as ErrorsRead;
}

/** The exit code of `child`, once it has ended, with all it wrote. */
export function endOf(child: ChildProcessByStdio<null, Readable, Readable>): Promise<ChildEnded> {
  const out: string[] = [];
  const said: string[] = [];
  child.stdout?.setEncoding("utf8").on("data", (chunk: string) => { out.push(chunk); });
  child.stderr?.setEncoding("utf8").on("data", (chunk: string) => { said.push(chunk); });
  return new Promise((resolve, reject) => child.once("error", reject).once("close", (code) => resolve({ code, out: out.join(""), said: said.join("") })));
}
