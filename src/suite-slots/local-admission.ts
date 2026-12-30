/**
 * WHETHER A SUITE MAY START WHEN NO BOARD ANSWERS (HEY-552): decided from the host's own figures, by the rules of the board's desk, and less exactly, since it knows no lease but counts every suite that runs as
 * {@link SUITE_LEAST_CORES} cores. A run with no answer is loaded only then, so the usual path loads nothing more.
 *
 * NO SUITE STARTS ON A HOST UNDER PRESSURE OR UNDER ITS MEMORY FLOOR. With no lease, one more starts when its cores fit beside the reserve and {@link ROOM_BYTES} fit above the floor and the reserve, and only the run that has
 * waited longest may. A RUN THAT HAS A LEASE has had its cores and memory given it, so it is held only for pressure and the floor.
 *
 * WHERE THERE IS NO BOARD AT ALL (a contributor's machine, no socket) the suite that has waited longest starts whenever none runs: a laptop that is always busy would otherwise never test.
 */
import { setTimeout as sleep } from "node:timers/promises";

import { liveSampleSeams, takeSample } from "../ticket-mode/host-pressure/sample.ts";
import { pressureState } from "../ticket-mode/host-pressure/state.ts";
import { floorOf, shortReason } from "../ticket-mode/jobserver/booking/floor.ts";
import { BYTES_PER_GB, gigabytes, reserveOf } from "../ticket-mode/jobserver/budget.ts";
import { jobserverSocket } from "../ticket-mode/jobserver/socket.ts";
import { ticketStateDirectoryOf } from "../ticket-mode/jobserver/ticket-state-directory.ts";
import { suiteLeast } from "../ticket-mode/jobserver/waiting/suite-asks.ts";
import type { LocalFacts } from "./local-admission.types.ts";
import type { Asking, HostLook } from "./parked-lease.types.ts";
import { holdersIn, isThere,waitersIn } from "./suite-slot-record.ts";

/** The memory that must be free above the floor and the reserve for one more suite. */
export const ROOM_BYTES = 4 * BYTES_PER_GB;

/**
 * Wait until this machine's figures let the suite of `asking` start, saying why it waits; a run with a `leasePid` was given its cores by a `budget run`. Its wait is recorded before it looks, so that the oldest goes
 * first.
 *
 * @throws the reason of `asking.signal` when that ends the wait
 */
export async function admitLocally(asking: Asking, leasePid: number | null): Promise<void> {
  const { env: environment, report } = asking;
  const hasSocket = isThere(jobserverSocket(ticketStateDirectoryOf(environment)));
  const held = { hasSocket, hasLease: leasePid !== null };
  report.record();
  let reason = await waitReason(asking, held);
  while (reason !== null) reason = await sayThenLook(asking, held, reason);
}

/** Say that the suite of `asking` waits for `reason`, pause, and look again as `held` says. */
async function sayThenLook(asking: Asking, held: Pick<LocalFacts, "hasSocket" | "hasLease">, reason: string): Promise<string | null> {
  const { report, pollMs, sleep: pause = sleep } = asking;
  report.say(reason);
  await pause(pollMs);
  return await waitReason(asking, held);
}

/** Why the suite of `asking`, which `held` says what it has, waits after one look at the host, or null. */
async function waitReason(asking: Asking, held: Pick<LocalFacts, "hasSocket" | "hasLease">): Promise<string | null> {
  const { env: environment, dir: directory, signal, look = async () => lookAtHost(environment) } = asking;
  signal?.throwIfAborted();
  const facts = { ...held, running: holdersIn(directory).length, isOldest: isOldestIn(directory) };
  return isFirstAlone(facts) ? null : localWait({ ...(await look()), ...facts });
}

/** Whether there is no board to ask (`hasSocket`), no suite runs (`running`) and none has waited longer (`isOldest`): such a suite starts with no look at the host, which starts programs. PURE. */
const isFirstAlone = ({ running, hasSocket, isOldest }: Pick<LocalFacts, "running" | "hasSocket" | "isOldest">): boolean => !hasSocket && running === 0 && isOldest;

/** Why the suite of `facts` waits, or null when it may start. PURE. */
export function localWait(facts: LocalFacts): string | null {
  const { hasLease, isOldest } = facts;
  if (isFirstAlone(facts)) return null;
  const held = hostHolds(facts);
  if (held !== null) return held;
  if (hasLease) return null;
  return isOldest ? noRoom(facts) : "waits its turn behind a suite that asked before it";
}

/** Why the host of `facts`, by its `sample` and pressure `state`, starts nothing, or null. PURE. */
function hostHolds({ sample, state }: LocalFacts): string | null {
  if ("unavailable" in sample) return null;
  return state?.state === "pressure" ? `waits: the host is under pressure (${state.why})` : shortReason(sample);
}

/** Why one more suite does not fit beside the `running` ones on the host of `facts`, by its `sample`, or null. A host that cannot be read is judged by its cores and its free memory alone. PURE. */
function noRoom({ sample, running }: LocalFacts): string | null {
  const totalBytes = "unavailable" in sample ? Infinity : sample.totalBytes;
  const reserve = reserveOf({ cores: sample.cores, totalBytes });
  const least = suiteLeast({}, sample);
  const usable = sample.cores - reserve.tokens;
  if (running > 0 && (running + 1) * least > usable) return `waits for cores: ${running} suite${running === 1 ? " runs" : "s run"}, each counted as ${least} cores, of the ${usable} left beside the reserve`;
  const free = "unavailable" in sample ? sample.freeBytes : sample.availableBytes - floorOf(sample) - reserve.memoryBytes;
  return free >= ROOM_BYTES ? null : `waits for memory: needs about ${gigabytes(ROOM_BYTES)}, ${gigabytes(Math.max(0, free))} free above what the host keeps`;
}

/** The host as this machine's figures, read as `environment` names them, show it now. */
async function lookAtHost(environment: NodeJS.ProcessEnv): Promise<HostLook> {
  const sample = await takeSample(liveSampleSeams(environment));
  return { sample, state: "unavailable" in sample ? null : pressureState(sample, null) };
}

/** Whether this process is the one that has waited longest of those recorded in `directory`. */
function isOldestIn(directory: string): boolean {
  const [first] = waitersIn(directory).toSorted((a, b) => a.began - b.began || a.pid - b.pid);
  return first === undefined || first.pid === process.pid;
}
