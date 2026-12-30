import type { QueueEntryView, RunDetailEntry, RunEvent } from "../../api/types.ts";
import type { RunEntry } from "../../runs/index.types.ts";
import type { RunLogHolder } from "./run-read.types.ts";

/**
 * The run the page draws: the queue's entry, which the shell reads every 5 s and which is the newest word on everything it holds, with the steps the run's own read adds (A11-270). Until that read answers, or when it
 * does not (the run is not on the queue it read, or the instance is unreachable), the entry alone: the steps appear in place when it does. PURE.
 * @param entry the run as the queue holds it
 * @param full the run's own read, or null when there is none
 */
export const detailOf = (entry: RunEntry, full: QueueEntryView | null): RunDetailEntry =>
  full === null ? entry : { ...entry, ...(full.entry.plannedSteps !== undefined && { plannedSteps: full.entry.plannedSteps }), ...(full.entry.currentStep !== undefined && { currentStep: full.entry.currentStep }) };

/**
 * The run's log: the one its own read sent, else, from an instance that does not answer that read (one from before A11-270), the one its queue still carries. Empty until either has come, and then the
 * Timeline is rebuilt from the run's times. PURE.
 * @param queue the queue the shell read, which may carry the logs of its runs
 * @param full the run's own read, or null when there is none
 * @param key the run's key in the queue's logs
 */
export function logOf(queue: object, full: QueueEntryView | null, key: string): readonly RunEvent[] {
  const carried = (queue as RunLogHolder).runLog;
  return full?.runLog ?? carried?.[key] ?? [];
}
