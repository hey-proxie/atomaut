// @ts-check
/** The machine a ticket process runs on (HEY-261): systemd's user manager, this host's ports, and the scope of the caller. All of it answers without holding the loop, since the board's pass uses it too. */
import { execFile } from "node:child_process";
import { connect, createServer } from "node:net";
import { setTimeout as wait } from "node:timers/promises";

import { attempt, attemptAsync } from "../../lib/attempt.ts";
import { acquireLock, ListenerLockHeldError } from "../../messaging/listen/listener-lock.ts";
import { assertServiceManagerAllowed } from "../../plugins/programs/service-manager-under-tests.ts";
import { unitOfProcess } from "../jobserver/service.ts";
import type { Lock, LockHeld, ProcessMachine, UnitCleaner, UnitSeams } from "./machine.types.ts";
import { TICKET_UNIT } from "./record.ts";

/** The longest a call of systemd's is waited for: a stop takes up to its unit's `TimeoutStopSec`, 20 seconds. */
const SYSTEMD_MS = 30_000;
const CONNECT_MS = 2000;
const HEALTH_MS = 5000;
const HTTP_OK = 200;
const HTTP_BAD = 400;

/**
 * `program` with `args`; resolves to its output, and rejects with the first line it said.
 * @param program the program the call runs
 * @param commandArguments the arguments it is given
 */
const run = (program: "systemctl" | "systemd-run", commandArguments: readonly string[]): Promise<string> => new Promise((done, failed) => {
  assertServiceManagerAllowed(program, commandArguments);
  execFile(program, [...commandArguments], { timeout: SYSTEMD_MS }, (error, stdout, stderr) => {
    if (error === null) done(stdout);
    else failed(new Error(stderr.trim().split("\n", 1)[0] || error.message));
  });
});

/** This machine, for `atomaut process`. */
export function liveMachine(): ProcessMachine {
  return {
    ...liveUnitSeams(),
    launch: async (commandArguments) => void (await run("systemd-run", ["--user", ...commandArguments])),
    portProblem, accepts: isAccepting, isHealthy,
    callerUnit: () => unitOfProcess(process.pid),
    lock: lockAt,
    wait: (ms) => wait(ms),
    now: Date.now,
  };
}

/** Take the lock file at `path`, or answer who has it. */
function lockAt(path: string): Lock | LockHeld {
  const taken = attempt(() => acquireLock(path));
  if (taken.ok) return taken.value;
  if (taken.error instanceof ListenerLockHeldError) return { holder: taken.error.holder };
  throw taken.error;
}

/** This machine's systemd, for the board's pass. */
export function liveUnitSeams(): UnitSeams {
  return {
    liveUnits: async () => liveUnitsIn(await run("systemctl", ["--user", "show", "--property=Id,ActiveState", "atomaut-ticket-*.service"])),
    stop: async (unit) => void (await run("systemctl", ["--user", "stop", unit])),
  };
}

/** This machine's systemd, for a command that clears a unit of its own. */
export function liveUnitCleaner(): UnitCleaner {
  return {
    stop: liveUnitSeams().stop,
    resetFailed: async (unit) => void (await run("systemctl", ["--user", "reset-failed", unit])),
    activeState: async (unit) => {
      const shown = await run("systemctl", ["--user", "show", "--property=ActiveState", "--value", unit]);
      return shown.trim();
    },
  };
}

/** The units of ticket processes that the manager's `shown` text lists as anything but ended. PURE. */
export function liveUnitsIn(shown: string): string[] {
  return shown.split("\n\n").flatMap((block) => {
    const unit = /^Id=(.+)$/m.exec(block)?.[1] ?? "";
    const isOver = /^ActiveState=(?:inactive|failed)$/m.test(block);
    return !isOver && TICKET_UNIT.test(unit) ? [unit] : [];
  });
}

/** Why `port` cannot be bound on every address of this machine, or null: it is bound for a moment to find out. */
export const portProblem = (port: number): Promise<string | null> => new Promise((done) => {
  const server = createServer();
  server.once("error", (error: NodeJS.ErrnoException) => done(error.code === "EADDRINUSE" ? `port ${port} is in use` : `port ${port} cannot be bound (${error.code ?? error.message})`));
  server.listen(port, () => server.close(() => done(null)));
});

/** Whether `port` accepts a connection on 127.0.0.1. */
const isAccepting = (port: number): Promise<boolean> => new Promise((done) => {
  const socket = connect({ port, host: "127.0.0.1", timeout: CONNECT_MS });
  socket.once("connect", () => done(true)).once("error", () => done(false)).once("timeout", () => done(false));
  socket.once("connect", () => socket.destroy()).once("timeout", () => socket.destroy());
});

/** Whether `address` answers with a 2xx or a 3xx within 5 seconds. */
export async function isHealthy(address: string): Promise<boolean> {
  const asked = await attemptAsync(() => fetch(address, { redirect: "manual", signal: AbortSignal.timeout(HEALTH_MS) }));
  if (!asked.ok) return false;
  await attemptAsync(() => asked.value.body?.cancel());
  return asked.value.status >= HTTP_OK && asked.value.status < HTTP_BAD;
}
