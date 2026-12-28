// @ts-check
import { join } from "node:path";

import { HOST_FILE_ENV } from "../ticket-mode/jobserver/ticket-state-directory.ts";
import { liveRunCount } from "../ticket-mode/queue/live-runs.ts";
import type { Queue } from "../ticket-mode/queue/queue-entries-and-outcomes.ts";
import { startingRunCount } from "../ticket-mode/queue/queue-readopt.ts";
import { readQueueAt } from "../ticket-mode/queue-store/read.ts";
import { readTicketSettings } from "../ticket-mode/settings/host-file-reading.ts";
import type { TicketSettings } from "../ticket-mode/settings/index.types.ts";
import { hostFilePath } from "./paths.ts";

/**
 * The queue file the settings name.
 * @param settings the ticket settings, which name the state directory
 */
export const queueFileOf = (settings: Pick<TicketSettings, "stateDir">): string => join(settings.stateDir, "tickets", "queue.json");

/**
 * The instance's live runs, from its queue file in the state directory the host file names. Null when there is no host file or it holds no
 * ticket settings: that machine's update is not held back by a queue it cannot read. A queue that cannot be read gives null, never zero, so the drain can tell unknown from none.
 * @param environment the environment that may name the host file
 */
export function readLiveRuns(environment: NodeJS.ProcessEnv = process.env): number | null {
  const queue = readQueue(environment);
  return queue === null ? null : liveRunCount(queue);
}

/**
 * The instance's queue, from the state directory the host file names, or null when that cannot be read. The instance is the queue's one writer, so this reads it as the instance last saved it.
 * @param environment the environment that may name the host file
 */
export function readQueue(environment: NodeJS.ProcessEnv = process.env): Queue | null {
  const settings = hostSettings(environment);
  return settings === null ? null : loadedQueue(settings);
}

function loadedQueue(settings: TicketSettings): Queue | null {
  try {
    return readQueueAt(queueFileOf(settings), settings.max);
  } catch {
    return null;
  }
}

/**
 * The host file's ticket settings, or null when they cannot be read.
 * @param environment the environment that may name the host file
 */
export function hostSettings(environment: NodeJS.ProcessEnv = process.env): TicketSettings | null {
  try {
    return readTicketSettings({ ...environment, [HOST_FILE_ENV]: hostFilePath(environment) });
  } catch {
    return null;
  }
}

/**
 * How many of the instance's runs are still starting (A11-294), or null when its queue cannot be read.
 * @param environment the environment that may name the host file
 */
export function readStartingRuns(environment: NodeJS.ProcessEnv = process.env): number | null {
  const queue = readQueue(environment);
  return queue === null ? null : startingRunCount(queue);
}
