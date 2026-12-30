/**
 * Waiting for an instance to answer or end, and what a start that failed is said with.
 */

import type { ChildProcess } from "node:child_process";

import { timedRead } from "./reads.ts";
import type { StartFailureFacts,StartWait } from "./start-wait.types.ts";
import { START_WAIT_MS, waitFor } from "./wait.ts";
import type { Condition } from "./wait.types.ts";

/** Waits for the instance of `start` to answer on its `port`, or to end first by code or by signal; on either failure calls its `stop` and throws what `startFailure` says, with the `output` it kept. */
export async function awaitAnswerOrExit(start: StartWait): Promise<void> {
  const failure = await startFailureOf(start);
  if (failure === null) return;
  await start.stop();
  throw new Error(failure);
}

/** What went wrong with the start of `port`'s `instance`, said with its `uiPort` and `output`: null when it answered and still runs. */
async function startFailureOf({ port, uiPort, instance, output }: Omit<StartWait, "stop">): Promise<string | null> {
  const reads: string[] = [];
  const hasTimedOut = await isWaitOver(port, instance, reads);
  const exit = exitOf(instance);
  if (exit === null && !hasTimedOut) return null;
  return startFailure({ waitedMs: START_WAIT_MS, lastRead: reads.at(-1) ?? "no read was made", exit, port, uiPort, output: output.text() });
}

/**
 * Waits for the instance at `port` to answer or end, and says whether the wait ran out.
 * @param port the instance's own port
 * @param instance the instance's child process
 * @param reads the report of each read of `/api/queue`, which this adds to
 * @returns true when the wait ran out before it answered or ended
 */
async function isWaitOver(port: number, instance: ChildProcess, reads: string[]): Promise<boolean> {
  try {
    await waitFor("the instance answering", answeredOrEnded(port, instance, reads));
    return false;
  } catch {
    return true;
  }
}

/**
 * The condition that the instance at `port` answers `/api/queue` with 200 or ends, reporting each read into `reads`.
 * @param port the instance's own port
 * @param instance the instance's child process
 * @param reads the report of each read, which this adds to
 * @returns the condition, which is checked again until it holds
 */
function answeredOrEnded(port: number, instance: ChildProcess, reads: string[]): Condition {
  return async () => {
    const read = await timedRead(port, "/api/queue");
    reads.push(read.status === 0 ? (read.error ?? "no answer") : String(read.status));
    return read.status === 200 || exitOf(instance) !== null;
  };
}

/** How the `child` ended, by code or by signal: null while it runs. PURE. */
export function exitOf(child: Pick<ChildProcess, "exitCode" | "signalCode">): string | null {
  if (child.exitCode !== null) return `exited ${child.exitCode}`;
  return child.signalCode === null ? null : `was killed by ${child.signalCode}`;
}

/** The message of an instance that did not start: when it ended, `exit` and its `output`; else what its `lastRead` of `/api/queue` saw after `waitedMs`, its `port` and `uiPort`, and its `output`. PURE. */
export function startFailure({ waitedMs, lastRead, exit, port, uiPort, output }: StartFailureFacts): string {
  if (exit !== null) return `the instance ${exit}: ${output}`;
  return `the instance did not answer /api/queue within ${waitedMs / 1000} s (its last read: ${lastRead}; ports ${port}/${uiPort}; still running: yes): ${output}`;
}
