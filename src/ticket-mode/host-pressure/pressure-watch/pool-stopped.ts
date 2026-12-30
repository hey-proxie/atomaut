// @ts-check
/** The pool's call for the pressure watch (HEY-159): the board stopped a run's command, and the run's log says so, beside the message to its worker (`tellRun`). */
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { updateEach } from "../../pool/pool-state.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { isLive } from "../../queue/queue-entries-and-outcomes.ts";
import { logEvent } from "../../queue/run-log.ts";
import { runUnitName } from "../../run-scope/scope.ts";
import type { CommandStoppedBody } from "./pool-stopped.types.ts";


/** Log `body` to each live ticket of the run scoped under `unit` on the board of `context`: a batch's tickets share one run. A run the queue does not name is logged nowhere. */
export function noteCommandStopped(context: PoolContext, unit: string, body: CommandStoppedBody): void {
  const members: Entry[] = context.store.get().entries.filter((entry) => isLive(entry) && runUnitName(entry.batch ?? entry.ticket.key) === unit);
  const at = context.now();
  updateEach(context, members, (queue, key) => logEvent(queue, key, { at, body }));
}
