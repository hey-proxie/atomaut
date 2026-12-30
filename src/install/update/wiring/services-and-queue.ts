/** The update's services, and what the queue says: the live and starting runs, and the releases that must stay. */
import { dirname } from "node:path";

import { defaultLedgerPath } from "../../../messaging/ledger/state.ts";
import { isAlive, listenerRelease, restartsItself } from "../../../messaging/watch/release-watch.ts";
import type { Queue } from "../../../ticket-mode/queue/queue-entries-and-outcomes.ts";
import { toolRootsInUse } from "../../../ticket-mode/queue/queue-pins.ts";
import { readLiveRuns, readQueue, readStartingRuns } from "../../instance-queue.ts";
import { TOOL_ROOT } from "../../paths.ts";
import { restartService, serviceState } from "../../service.ts";
import { pruneVersions } from "../../tool-copy/tool-install.ts";
import { toolDirectory } from "../../tool-copy/tool-versions.ts";
import type { UpdateDependencies } from "../index.types.ts";
import type { ListenerNoteView, WiringFacts } from "../wiring.types.ts";

export function serviceDependencies(wired: WiringFacts): Pick<UpdateDependencies, "state" | "restart" | "restartsItself" | "liveRuns" | "startingRuns" | "pause" | "inUse" | "prune"> {
  const { home, services } = wired;
  return {
    state: (name) => serviceState(name, services),
    restart: (name) => restartService(name, services),
    restartsItself: (name) => name === "listener" && restartsItself(dirname(defaultLedgerPath(home, process.env)), { now: Date.now(), alive: isAlive }),
    ...queueDependencies(wired),
  };
}

function queueDependencies({ home }: WiringFacts): Pick<UpdateDependencies, "liveRuns" | "startingRuns" | "pause" | "inUse" | "prune"> {
  const tool = toolDirectory(process.env, home);
  return {
    liveRuns: () => readLiveRuns(),
    startingRuns: () => readStartingRuns(),
    pause: (ms) => {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    },
    inUse: () => versionsInUse(readQueue(), { state: dirname(defaultLedgerPath(home, process.env)), now: Date.now(), alive: isAlive }),
    prune: (inUse) => pruneVersions({ tool, inUse, self: TOOL_ROOT }),
  };
}

/**
 * The releases that must stay: those the runs on `queue` use, and the one a listener that restarts itself still runs, from its note in `state` (fresh at `now`,
 * its process `alive`). Null when the queue cannot be read, so nothing is pruned.
 */
export function versionsInUse(queue: Queue | null, { state, now, alive }: ListenerNoteView): string[] | null {
  if (queue === null) return null;
  const listener = listenerRelease(state, { now, alive });
  return [...toolRootsInUse(queue), ...(listener === null ? [] : [listener])];
}
