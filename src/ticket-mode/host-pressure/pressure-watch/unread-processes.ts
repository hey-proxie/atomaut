// @ts-check
/**
 * What a hold makes of a process the board may not read (HEY-460): its figures are unknown, not zero. With `io` refused its disk figure is not known and its CPU ticks are; with `stat` refused neither is, nor its parent or start time.
 *
 * AN UNREAD PROCESS IS AT WORK on a disk hold when its CPU ticks, those of its reaped children included, have risen since the hold's clocks started: a wrapper that waits for its child shows the ended child's work only there. An idle
 * one, such as a key agent that forbids reading, therefore does not switch the watch off. One whose `stat` is refused is always at work. On a CPU hold only that one counts as unknown, since the ticks of the others are read.
 */
import type { RunProcess } from "../host-readings/run-processes.types.ts";
import type { HoldResource } from "./hold.types.ts";
import type { TallyOf } from "./unread-processes.types.ts";

/** Whether the `stat` of `process` was read, so its parent, start time and CPU ticks are known. PURE. */
export const hasStat = (process: RunProcess): boolean => process.unread !== true || process.ppid !== 0;

/** Whether the figure a hold on `resource` adds up is not known for `process`. PURE. */
export const isUnknown = (process: RunProcess, resource: HoldResource): boolean => process.unread === true && (resource === "io" || !hasStat(process));

/**
 * Those of the `processes` that keep a hold on `resource` from knowing who causes it. PURE.
 *
 * @param resource what holds starts
 * @param processes the processes that run now
 * @param tallyOf what the hold keeps of each
 */
export function unreadAtWork(resource: HoldResource, processes: readonly RunProcess[], tallyOf: TallyOf): RunProcess[] {
  const hasRisen = (process: RunProcess): boolean => {
    const { ticks, ticksFrom } = tallyOf(process);
    return ticks !== null && ticksFrom !== null && ticks > ticksFrom;
  };
  return processes.filter((process) => isUnknown(process, resource) && (!hasStat(process) || hasRisen(process)));
}

/**
 * `processes` with the start time of each whose `stat` was refused taken from the process of its pid at the `previous` look: "the same process" then goes by pid. PURE.
 *
 * @param processes the processes as they were read
 * @param previous the processes of the last look
 */
export function withKnownStarts(processes: readonly RunProcess[], previous: ReadonlyMap<string, RunProcess>): RunProcess[] {
  const started = new Map(previous.values().map((process) => [process.pid, process.started]));
  return processes.map((process) => (hasStat(process) ? process : { ...process, started: started.get(process.pid) ?? 0 }));
}
