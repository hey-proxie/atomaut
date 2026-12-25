// @ts-check
/** The pool's call for the pressure watch (HEY-159): the board stopped a run's command, and the run's log says so, beside the message to its worker (`tellRun`). */
import type { PoolContext } from "../pool/pool-context.ts";
import { updateEach } from "../pool/pool-state.ts";
import { type Entry, isLive } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent } from "../queue/run-log.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import { runUnitName } from "../run-scope/scope.ts";

/** The event the board logs when it stops a run's command: the log's own, without its time. */
export type CommandStoppedBody = Omit<Extract<RunEvent, { kind: "command-stopped" }>, "at">;

/** Log `body` to each live ticket of the run scoped under `unit` on the board of `ctx`: a batch's tickets share one run. A run the queue does not name is logged nowhere. */
export function noteCommandStopped(ctx: PoolContext, unit: string, body: CommandStoppedBody): void {
  const members: Entry[] = ctx.store.get().entries.filter((entry) => isLive(entry) && runUnitName(entry.batch ?? entry.ticket.key) === unit);
  const at = ctx.now();
  updateEach(ctx, members, (queue, key) => logEvent(queue, key, { at, body }));
}
