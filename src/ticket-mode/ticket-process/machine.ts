// @ts-check
/** The machine a ticket process runs on (HEY-261): systemd's user manager, this host's ports, and the scope of the caller. All of it answers without holding the loop, since the board's pass uses it too. */
import { execFile } from "node:child_process";
import { connect, createServer } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import { attempt, attemptAsync } from "../../lib/attempt.ts";
import { acquireLock, ListenerLockHeld } from "../../messaging/listener-lock.ts";
import { assertServiceManagerAllowed } from "../../plugins/service-manager-under-tests.ts";
import { unitOfProcess } from "../jobserver/service.ts";
import { TICKET_UNIT } from "./record.ts";

/** The longest a call of systemd's is waited for: a stop takes up to its unit's `TimeoutStopSec`, 10 seconds. */
const SYSTEMD_MS = 30_000;
const CONNECT_MS = 2_000;
const HEALTH_MS = 5_000;
const HTTP_OK = 200;
const HTTP_BAD = 400;

/** What the board's pass reads and does on the machine. */
export type UnitSeams = Readonly<{
  /** The units of ticket processes that live now; rejects with what systemd said, as on a host without it. */
  liveUnits: () => Promise<readonly string[]>;
  /** Stop a unit and everything in it, and wait until it has ended; rejects with what systemd said. */
  stop: (unit: string) => Promise<void>;
}>;

/** What clears one unit of this user's manager, and reads how it stands after. */
export type UnitCleaner = Pick<UnitSeams, "stop"> & Readonly<{
  /** Forget that a unit failed; rejects with what systemd said, as for a unit it no longer holds. */
  resetFailed: (unit: string) => Promise<void>;
  /** The unit's `ActiveState`, which is `inactive` for a unit systemd does not hold; rejects with what systemd said. */
  activeState: (unit: string) => Promise<string>;
}>;

/** A lock file that was taken. */
export type Lock = Readonly<{ release: () => void }>;

/** What `atomaut process` reads and does on the machine. */
export type ProcessMachine = UnitSeams & Readonly<{
  /** `systemd-run --user` with `args`; rejects with what it said. */
  launch: (args: readonly string[]) => Promise<void>;
  /** Why `port` cannot be bound, or null when it can. */
  portProblem: (port: number) => Promise<string | null>;
  /** Whether `port` accepts a connection on 127.0.0.1. */
  accepts: (port: number) => Promise<boolean>;
  /** Whether the health address answers well. */
  isHealthy: (address: string) => Promise<boolean>;
  /** The run's unit of the scope the caller is in, or null outside every run's scope. */
  callerUnit: () => string | null;
  /** Take the lock file at `path`, or say which live process has it; one whose holder is gone is taken over. */
  lock: (path: string) => Lock | Readonly<{ holder: number }>;
  wait: (ms: number) => Promise<void>;
  now: () => number;
}>;

/** `program` with `args`; resolves to its output, and rejects with the first line it said. */
const run = (program: "systemctl" | "systemd-run", args: readonly string[]): Promise<string> => new Promise((done, failed) => {
  assertServiceManagerAllowed(program, args);
  execFile(program, [...args], { timeout: SYSTEMD_MS }, (err, stdout, stderr) => {
    if (err === null) done(stdout);
    else failed(new Error(stderr.trim().split("\n")[0] || err.message));
  });
});

/** This machine, for `atomaut process`. */
export function liveMachine(): ProcessMachine {
  return {
    ...liveUnitSeams(),
    launch: async (args) => void (await run("systemd-run", ["--user", ...args])),
    portProblem, accepts, isHealthy,
    callerUnit: () => unitOfProcess(process.pid),
    lock: lockAt,
    wait: (ms) => wait(ms),
    now: Date.now,
  };
}

/** Take the lock file at `path`, or answer who has it. */
function lockAt(path: string): Lock | Readonly<{ holder: number }> {
  const taken = attempt(() => acquireLock(path));
  if (taken.ok) return taken.value;
  if (taken.error instanceof ListenerLockHeld) return { holder: taken.error.holder };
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
    activeState: async (unit) => (await run("systemctl", ["--user", "show", "--property=ActiveState", "--value", unit])).trim(),
  };
}

/** The units of ticket processes that the manager's `shown` text lists as anything but ended. PURE. */
export function liveUnitsIn(shown: string): string[] {
  return shown.split("\n\n").flatMap((block) => {
    const unit = /^Id=(.+)$/m.exec(block)?.[1] ?? "";
    const isOver = /^ActiveState=(?:inactive|failed)$/m.test(block);
    return TICKET_UNIT.test(unit) && !isOver ? [unit] : [];
  });
}

/** Why `port` cannot be bound on every address of this machine, or null: it is bound for a moment to find out. */
export const portProblem = (port: number): Promise<string | null> => new Promise((done) => {
  const server = createServer();
  server.once("error", (err: NodeJS.ErrnoException) => done(err.code === "EADDRINUSE" ? `port ${port} is in use` : `port ${port} cannot be bound (${err.code ?? err.message})`));
  server.listen(port, () => server.close(() => done(null)));
});

/** Whether `port` accepts a connection on 127.0.0.1. */
const accepts = (port: number): Promise<boolean> => new Promise((done) => {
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
