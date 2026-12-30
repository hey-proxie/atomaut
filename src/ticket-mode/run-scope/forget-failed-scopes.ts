// @ts-check
/**
 * The board clears the failed scope of a command its `budget run` left behind (HEY-467): a command stopped for memory is no failed service of the host.
 *
 * A SCOPE IS TAKEN ONLY WHEN THE PASS BEFORE SAW IT FAILED TOO, so this does not race the `budget run` that clears its own. It is one of a run this board has a folder for, or of a run that has no folder on any board (a reviewer's,
 * a new-ticket, verifier or publish run's). Break-check's scopes are break-check's to clear.
 *
 * NOTHING IS LOST BY CLEARING: a command stopped at its cap is first said on its run's log, or, for a run no longer live, in the board's own, unless `budget run` already told the board of it.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { noteCommandStopped } from "../host-pressure/pressure-watch/pool-stopped.ts";
import { gigabytes } from "../jobserver/budget.ts";
import { isAtCap } from "../jobserver/leased-command/command-cap.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { isLive } from "../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../queue/run-log.ts";
import type { Clearing, FailedScope, Forgetting, Stopped, Sweep } from "./forget-failed-scopes.types.ts";
import { runUnitName } from "./scope.ts";
import type { ScopeSeams } from "./scope.types.ts";

/** A command scope's name, not break-check's: its unit, then the time in ms it was made (13 digits) and the pid of its `budget run`. */
const COMMAND_SCOPE = /^(agent-org-run-[^-]+)-cmd-(\d{13})(\d+)\.scope$/;
/** The units of the runs that have no run folder on any board. */
const FOLDERLESS_UNIT = /^agent-org-run-(reviewer_|t_writer_|t_publish_)/;

const seenBefore = new WeakMap<PoolContext, ReadonlySet<string>>();

/**
 * Clear each of the `failed` command scopes of this board's that the pass before saw failed too. It never throws: a clearing that fails is said once.
 * @param context the board
 * @param seams what the machine is read and called through
 * @param forgetting what the pass is over
 * @param forgetting.failed the scopes of the runs' slice that are failed now
 * @param forgetting.units the units this board has a run folder for
 * @param forgetting.say how a line is said once
 */
export async function forgetFailedScopes(context: PoolContext, seams: ScopeSeams, { failed, ...forgetting }: Sweep): Promise<void> {
  const { resetFailed } = seams;
  if (resetFailed === undefined) return;
  const cleared = await attemptAsync(() => clearSeenTwice(context, failed, { ...forgetting, resetFailed }));
  if (!cleared.ok) forgetting.say("failed scopes", `the failed scopes of commands were not cleared (${messageOf(cleared.error)})`);
}

/**
 * Clear those of the `failed` scopes that the pass before on the board of `context` saw too, as `clearing` does.
 * @param context the board
 * @param failed the command scopes that are failed now
 * @param clearing what one is cleared with
 */
async function clearSeenTwice(context: PoolContext, failed: readonly FailedScope[], clearing: Clearing): Promise<void> {
  const before = seenBefore.get(context) ?? new Set<string>();
  seenBefore.set(context, new Set(failed.map(({ name }) => name)));
  const due = failed.filter(({ name }) => before.has(name));
  for (const scope of due) await forgetOne(context, scope, clearing);
}

/**
 * Say that `scope` was stopped at its cap when it was and this board has not, then clear it, when it is one of this board's to clear.
 * @param context the board
 * @param scope the failed scope
 * @param clearing what it is cleared with
 * @param clearing.units the units this board has a run folder for
 * @param clearing.say how a line is said once
 * @param clearing.resetFailed the user manager's `reset-failed`
 */
async function forgetOne(context: PoolContext, scope: FailedScope, { units, say, resetFailed }: Clearing): Promise<void> {
  const [, unit, time, pid] = COMMAND_SCOPE.exec(scope.name) ?? [];
  if (unit === undefined || !(units.has(unit) || FOLDERLESS_UNIT.test(unit))) return;
  const isStopped = scope.result === "oom-kill" && isAtCap({ peak: scope.peakBytes, cap: scope.capBytes });
  if (isStopped) sayStopped(context, { scope, unit, time: Number(time), pid: Number(pid) }, say);
  const reset = await attemptAsync(() => resetFailed(scope.name));
  if (!reset.ok) say(`reset ${scope.name}`, `the failed scope ${scope.name} was not cleared (${messageOf(reset.error)}); tried again at the next pass`);
}

/**
 * Put a stop on the log of its run, or `say` it in the board's own when no run of its unit is live; nothing when a log of the unit already holds it.
 * @param context the board
 * @param stopped the stop
 * @param stopped.scope the failed scope
 * @param stopped.unit its run's unit
 * @param stopped.time when the scope was made
 * @param stopped.pid its `budget run`
 * @param say how a line is said once
 */
function sayStopped(context: PoolContext, { scope, unit, time, pid }: Stopped, say: Forgetting["say"]): void {
  const { entries, runLog = {} } = context.store.get();
  const members = entries.filter((entry) => runUnitName(entry.batch ?? entry.ticket.key) === unit);
  const keys = new Set([...members.map((entry) => entry.ticket.key), ...Object.keys(runLog).filter((key) => runUnitName(key) === unit)]);
  const isSaid = [...keys].some((key) => logOf(context.store.get(), key).some((event) => event.kind === "command-stopped" && event.resource === "memory" && event.pid === pid));
  if (isSaid) return;
  if (!members.some(isLive)) return say(`stopped ${scope.name}`, `${unit}: its command in ${scope.name} was stopped for memory at ${gigabytes(scope.capBytes)}`);
  noteCommandStopped(context, unit, { kind: "command-stopped", command: scope.name, pid, resource: "memory", heldMs: context.now() - time, figure: gigabytes(scope.capBytes) });
}
