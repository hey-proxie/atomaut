/**
 * A SUITE STARTS ON ITS LEASE (HEY-552, `docs/adr/0043-a-suite-starts-when-the-jobserver-leases-it-its-least-cores.md`). Inside a `budget run` it asks the board with the op `suite`: the board parks the lease while the suite waits its
 * turn, so a run that waits holds neither cores nor a slot (HEY-506), and books it again as a suite's. The connection stays open while the suite runs, which is how the board knows of it.
 *
 * WITH NO ANSWER FROM THE BOARD the host's own figures decide (`local-admission.ts`, loaded only then). A board that answers and gives nothing, one of an earlier release among them, stops no run that has a lease.
 *
 * A RUN THAT WAITS STARTS NO PROGRAM AT EACH LOOK: it waits on the socket.
 *
 * EVERY SUITE LOADS THIS, so it imports only the light modules of the jobserver.
 */
import { existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

import { attempt, attemptAsync } from "../lib/attempt.ts";
import { RUN_ENV } from "../ticket-mode/jobserver/budget-arguments.ts";
import { connectJobserver } from "../ticket-mode/jobserver/client.ts";
import type { JobserverClient } from "../ticket-mode/jobserver/index.types.ts";
import { jobserverSocket } from "../ticket-mode/jobserver/socket.ts";
import { ticketStateDirectoryOf } from "../ticket-mode/jobserver/ticket-state-directory.ts";
import type { Admission, AdmissionRequest, Asking, BoardConnect, Release, Said, SayingWhy, SuiteCallOf } from "./parked-lease.types.ts";
import { hasHolderBelow } from "./suite-slot-record.ts";
import { waitReport } from "./suite-slot-wait-report.ts";

/** How often, and how far apart, a board that does not answer is tried: one that restarts is back by then. */
const CONNECT_TRIES = 10;
const RETRY_MS = 1000;

/**
 * Wait until the suite of `request` may start.
 *
 * @throws the reason of `request.signal` when that ends the wait
 */
export async function admitSuite(request: AdmissionRequest): Promise<Admission> {
  const { dir: directory, write, reportMs, now = Date.now, label } = request;
  const report = waitReport({ slotDir: directory, write, reportMs, now, label });
  const release = await releaseOrForget({ ...request, report });
  const waited = report.waited();
  return { waited: () => waited, taken: report.taken, release: () => { report.taken(); release(); } };
}

/** {@link releaseWhenAdmitted} of `asking`, whose record of a wait is deleted when the wait fails. */
async function releaseOrForget(asking: Asking): Promise<Release> {
  try {
    return await releaseWhenAdmitted(asking);
  } catch (error) {
    asking.report.taken();
    throw error;
  }
}

/**
 * Wait until the suite of `asking` may start, and answer what ends it: asked of the board under a lease, else decided here. A lease under which a suite runs already is not asked for: the board may have forgotten that
 * suite, as after a restart, and would park the cores it is using.
 */
async function releaseWhenAdmitted(asking: Asking): Promise<Release> {
  const pid = leasePidOf(asking.env);
  const answered = pid === null || hasHolderBelow(asking.dir, pid) ? null : await askBoard(pid, asking);
  if (answered !== null) return answered;
  const { admitLocally } = await import("./local-admission.ts");
  await admitLocally(asking, pid);
  return nothingToEnd;
}

/** What ends a suite that no board was told of. */
function nothingToEnd(): void {}

/** The pid of the `budget run` that the process with `environment` runs under, or null outside one. */
export function leasePidOf(environment: AdmissionRequest["env"]): number | null {
  const pid = Number(environment[RUN_ENV]?.split(":", 1)[0]);
  return pid > 0 ? pid : null;
}

/**
 * What ends the suite of the lease of `pid`, once the board has answered `asking`; null when no board answers. A board that goes away while the suite waits is asked again, by the same time of the first ask, so that a
 * restart costs the suite no turn.
 */
async function askBoard(pid: number, asking: Asking): Promise<Release | null> {
  const { env: environment, signal, now = Date.now } = asking;
  const socket = jobserverSocket(ticketStateDirectoryOf(environment));
  if (!existsSync(socket)) return null;
  const call = { pid, askedAt: now(), socket };
  let answered: Release | null = null;
  for (let tried = 1; answered === null && tried <= CONNECT_TRIES; tried += 1) answered = await tryBoard(call, asking, tried);
  signal?.throwIfAborted();
  return answered;
}

/** The try numbered `tried` of `call` for `asking`, after a pause from the second on: what ends the suite, or null when the board did not answer. */
async function tryBoard(call: SuiteCallOf, asking: Asking, tried: number): Promise<Release | null> {
  const { signal, sleep: pause = sleep, connect = connectJobserver } = asking;
  signal?.throwIfAborted();
  if (tried > 1) await pause(RETRY_MS);
  const connected = await attemptAsync(() => connect(call.socket));
  if (!connected.ok) return null;
  const asked = await attemptAsync(() => answerOn(connected.value, call, asking));
  if (asked.ok) return asked.value;
  connected.value.close();
  return null;
}

/** Put the op `suite` of `call` to the board on `client`, and answer what ends the suite once the board has answered `asking`. REJECTS when the connection closes first. */
async function answerOn(client: JobserverClient, call: SuiteCallOf, asking: Asking): Promise<Release> {
  await askedWhileSaying(client, call, asking);
  client.unref();
  return () => void attempt(() => client.close());
}

/** Wait for the board's answer to `call` on `client`, saying why `asking` waits, until its signal closes the connection, which withdraws the ask. */
async function askedWhileSaying(client: JobserverClient, call: SuiteCallOf, asking: Asking): Promise<void> {
  const waiting = sayingWhy(client, call, asking);
  try {
    await client.suite(call.pid, waiting.told, call.askedAt);
  } finally {
    waiting.stop();
  }
}

/**
 * What says why `asking` waits for `call`: at once what the board has `told`, and then, until it is told to `stop`, what the board says now, each time a report is due. Until then the signal of `asking` closes
 * `client`, which withdraws the ask.
 */
function sayingWhy(client: JobserverClient, call: SuiteCallOf, asking: Asking): SayingWhy {
  const { report, pollMs } = asking;
  const unfollow = closingOnAbort(client, asking.signal);
  const said: Said = { reason: null, isLooking: false };
  const tick = setInterval(() => void sayAgain(call, asking, said), pollMs);
  const told = (why: string): void => {
    Object.assign(said, { reason: why });
    report.say(why);
  };
  return { told, stop: () => { clearInterval(tick); unfollow(); } };
}

/** Close `client` when `signal` aborts, until what this answers is called; one that has aborted already is thrown, since it says so to no listener. */
function closingOnAbort(client: JobserverClient, signal: AbortSignal | undefined): Release {
  signal?.throwIfAborted();
  const withdraw = (): void => client.close();
  signal?.addEventListener("abort", withdraw);
  return () => signal?.removeEventListener("abort", withdraw);
}

/** When a report of `asking` is due, say what the board says now of `call`, else what was `said` last; nothing before the board has said anything, or while another look runs. */
async function sayAgain(call: SuiteCallOf, asking: Asking, said: Said): Promise<void> {
  const { report, connect = connectJobserver } = asking;
  if (said.reason === null || said.isLooking || !report.isDue()) return;
  Object.assign(said, { isLooking: true });
  const reason = (await reasonNow(() => connect(call.socket), call.pid)) ?? said.reason;
  report.say(reason);
  Object.assign(said, { reason, isLooking: false });
}

/** Why the ask of the lease of `pid` waits now, as the board that `connect` reaches lists it, or null when it cannot be read. */
async function reasonNow(connect: BoardConnect, pid: number): Promise<string | null> {
  const read = await attemptAsync(async () => {
    using client = await connect();
    const { waiting = [] } = await client.budget(pid);
    return waiting.find((each) => each.pid === pid)?.reason ?? null;
  });
  return read.ok ? read.value : null;
}
