// @ts-check
/** Why a command that was stopped for memory was stopped, and telling the board of it. */
import { attemptAsync } from "../../../lib/attempt.ts";
import { reviewCapOf, uncappedInReviewWords } from "../../review-cap/capped-command.ts";
import { leastBytesOf } from "../booking/worker-memory.ts";
import type { Killed, Scope } from "../budget-command.types.ts";
import type { CommandDependencies, NextAllowed, Share, StoppedAsk } from "../index.types.ts";
import { isOomKilled, oomCountOf, stoppedWords, uncappedOomWords, uncappedWords } from "../leased-command/command-cap.ts";
import { onConnection } from "../share/budget-share.ts";

/** How a command ends that SIGTERM ended, as systemd's can one whose scope had a process killed for memory. */
const TERMINATED_EXIT = 143;

/** Whether the command that `ended` in `scope` was ended by the SIGTERM of a stop for memory, read over `dependencies`. */
export async function isTerminatedForMemory(dependencies: CommandDependencies, scope: Scope | null, ended: number): Promise<boolean> {
  return ended === TERMINATED_EXIT && scope !== null && (await isOomKilled(dependencies, scope.name));
}

/** The `oom` count of the parent slice as `sliceMemoryEvents` reads it now, or null. */
export const sliceOomCount = ({ sliceMemoryEvents }: CommandDependencies): number | null => oomCountOf(sliceMemoryEvents?.() ?? null);

/** Why the command of `killed`, its `ask`, under `share`, which ended killed, was stopped, read from its `scope` over `dependencies`; `oomBefore` is its slice's `oom` count from before it started, and `isTerminated` says SIGTERM ended it after a memory kill. */
export async function killedWords(dependencies: CommandDependencies, share: Share, killed: Killed): Promise<string> {
  const { ask, scope, oomBefore, isTerminated } = killed;
  if (scope === null) return reviewCapOf(dependencies, killed) === null ? uncappedWords(ask.name) : uncappedInReviewWords(ask.name);
  if (!scope.isCapped) return isTerminated ? uncappedOomWords(dependencies, scope.name, ask.name) : uncappedWords(ask.name);
  const oomAfter = sliceOomCount(dependencies);
  const rise = oomBefore === null || oomAfter === null ? {} : { oomRise: oomAfter - oomBefore };
  const capped = { name: ask.name, scope: scope.name, leasedBytes: ask.elastic === true ? null : share.memoryBytes, isMemoryNamed: ask.memoryBytes !== undefined, ...(share.isLimitBooked === true && { isLimitBooked: true as const }), ...(share.bookedBytes !== undefined && { bookedBytes: share.bookedBytes }), ...rise };
  const least = leastBytesOf({ ...ask, memoryBytes: undefined });
  return stoppedWords(dependencies, capped, (figures) => toldOfStop(dependencies, { pid: dependencies.pid, scope: scope.name, ...figures }, least));
}

/** Tell the board of `dependencies` of the `stop`, and answer what the next run will be allowed, never under the `least` this command names, which the board does not keep with its lease; null when it does not answer or is of an earlier release. */
async function toldOfStop(dependencies: CommandDependencies, stop: StoppedAsk, least: number): Promise<NextAllowed | null> {
  const told = await attemptAsync(() => onConnection(dependencies, (client) => client.stopped(stop)));
  return told.ok && told.value.ok ? { nextBytes: Math.max(told.value.nextBytes, least), isMost: told.value.isMost, ...(told.value.isLimitBooked === true && { isLimitBooked: true as const }) } : null;
}
