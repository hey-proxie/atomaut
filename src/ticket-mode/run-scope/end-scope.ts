/**
 * How the board ends a left run scope (HEY-559): SIGTERM, and SIGKILL for what is still there {@link STOP_GRACE_MS} later. systemd alone waits out the unit's stop timeout, 90 s by default, while a process that ignores
 * SIGTERM keeps its suite slot.
 *
 * @module
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { KillWords } from "./end-scope.types.ts";
import { isScopeGone, killScope, stopScope } from "./scope.ts";
import type { ScopeSeams, ScopeStop } from "./scope.types.ts";

/** How long a stopped scope has to end by itself before what is left of it is killed. */
export const STOP_GRACE_MS = 10_000;

/**
 * Stop `scope` through `seams`, and kill what is left of it after the grace, which is not waited for. Answers what the stop did. THROWS when the manager refuses the stop.
 * @param seams the manager's seams
 * @param scope the scope's unit name
 * @param said told what became of a scope that did not end by itself
 */
export async function endScope(seams: ScopeSeams, scope: string, said: KillWords): Promise<ScopeStop> {
  const stop = await stopScope(seams, scope);
  if (stop === "stopped") void killWhatIsLeft(seams, scope, said);
  return stop;
}

/** After the grace, kill what `scope` still holds through `seams`, telling `said`. It never rejects: a scope that cannot be killed is said, and the minute pass stops it again. */
async function killWhatIsLeft(seams: ScopeSeams, scope: string, said: KillWords): Promise<void> {
  const killed = await attemptAsync(async () => {
    await seams.wait(STOP_GRACE_MS);
    if (await isScopeGone(seams, scope)) return;
    await killScope(seams, scope);
    said(`had not ended ${STOP_GRACE_MS / 1000} s after SIGTERM, so SIGKILL was sent to what was left of it`);
  });
  if (!killed.ok && !(await isScopeGone(seams, scope))) said(`could not be killed (${messageOf(killed.error)})`);
}
