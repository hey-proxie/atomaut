// @ts-check
/**
 * How the supervisor of a ticket process ends what else is in its unit (HEY-473): SIGTERM, then SIGKILL for what still lives at a deadline.
 *
 * THE DEADLINE IS A TIME ON A CLOCK, never a count of waits. Under processor pressure each look takes longer than the wait after it, so a count of waits passed the unit's `TimeoutStopSec`, and systemd killed the supervisor and called the unit
 * failed.
 */
import type { Ending, EndSeams } from "./end-others.types.ts";

/** How long what is told to end has before it is killed: well inside the unit's own `TimeoutStopSec`. */
const END_MS = 8_000;
const END_LOOK_MS = 100;
const MS_PER_SECOND = 1_000;

/** What is recorded of a process that had to be killed. */
export const KILLED = `killed: still running ${END_MS / MS_PER_SECOND} s after it was told to end`;

/** The ending of the others over `seams`. A call while one is under way joins it, so each caller learns whether it killed. */
export function endingOfOthers(seams: EndSeams): Ending {
  let underWay: Promise<boolean> | null = null;
  async function endThenForget(): Promise<boolean> {
    try {
      return await endOthers(seams);
    } finally {
      underWay = null;
    }
  }
  return () => (underWay ??= endThenForget());
}

/** Over `seams`, tell the others to end, look until none is left or {@link END_MS} have passed, and kill what is left. */
async function endOthers(seams: EndSeams): Promise<boolean> {
  const deadline = seams.now() + END_MS;
  let left = seams.others();
  signalEach(seams, left, "SIGTERM");
  while (left.length > 0 && seams.now() < deadline) {
    await seams.wait(END_LOOK_MS);
    left = seams.others();
  }
  signalEach(seams, left, "SIGKILL");
  return left.length > 0;
}

const signalEach = ({ signal }: EndSeams, pids: readonly number[], name: NodeJS.Signals): void => {
  for (const pid of pids) signal(pid, name);
};
