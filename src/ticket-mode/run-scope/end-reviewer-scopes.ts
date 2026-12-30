/**
 * The scopes of a review the board has just ended are ended at once (HEY-559): a reviewer's `check:changed` held a suite slot for minutes after its verdict. ONE LOOK IS ENOUGH here, unlike the minute pass
 * (`end-left-scopes.ts`), because the board itself closed or replaced the reviewer. The rest is that pass's rule: only the board's own scopes, none that holds an open pane's shell, none of a unit with an unscoped pane,
 * and nothing when the panes cannot be read. The scopes are listed before the panes are read, so one made meanwhile is never ended.
 *
 * @module
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { boardOf, leftScopes, stopLeft } from "./end-left-scopes.ts";
import { openPanes } from "./end-left-scopes/open-panes.ts";
import { nameOf } from "./end-left-scopes/scope-names.ts";
import type { SliceScope } from "./scope.types.ts";

/**
 * End the left scopes of the reviewer `units` now.
 * @param context the board
 * @param units the units of the reviewers that have just ended
 */
export async function endReviewerScopes(context: PoolContext, units: ReadonlySet<string>): Promise<void> {
  await endLeftOf(context, await listReviewerScopes(context, units));
}

/**
 * The scopes of the reviewer `units` there are now; none on a board that reads no scopes, or when they cannot be listed, which is said.
 * @param context the board
 * @param units the units of the reviewers, as `runUnitName` names them
 */
export async function listReviewerScopes(context: PoolContext, units: ReadonlySet<string>): Promise<readonly SliceScope[]> {
  const list = context.deps.runScopes?.scopes;
  if (list === undefined || units.size === 0) return [];
  const listed = await attemptAsync(list);
  if (!listed.ok) {
    log(`the scopes of an ended review were not listed (${messageOf(listed.error)}); the pass of each minute ends them`);
    return [];
  }
  return listed.value.filter((scope) => scope.failed === undefined && units.has(nameOf(scope.name)?.unit ?? ""));
}

/**
 * End those of `scopes`, as {@link listReviewerScopes} listed them, that no open pane is in. It never throws: when the panes cannot be read, nothing is ended and that is said.
 * @param context the board
 * @param scopes the ended review's scopes
 */
export async function endLeftOf(context: PoolContext, scopes: readonly SliceScope[]): Promise<void> {
  const seams = context.deps.runScopes;
  if (seams === undefined || scopes.length === 0) return;
  const read = await attemptAsync(() => openPanes(context, seams));
  if (!read.ok) return log(`the scopes of an ended review were not ended (${messageOf(read.error)}); the pass of each minute ends them`);
  const left = leftScopes(scopes, read.value, boardOf(context));
  for (const scope of left) await stopLeft(context, seams, scope);
}
