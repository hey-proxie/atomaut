// @ts-check
/**
 * The work a pool starts and does not wait for, so that one caller can wait for all of it (HEY-537): a test must not remove a board's state folder while any of it can still write there.
 * Work is registered where it is defined, so one line covers every caller. Nothing the board does waits on the register.
 *
 * @module
 */
import { endingWith, onceEnded } from "../../lib/running-work.ts";
import type { PoolContext } from "./pool-context.types.ts";
import type { WorkRecord } from "./work-under-way.types.ts";

const UNDER_WAY = new WeakMap<object, Set<WorkRecord>>();

/**
 * {@link underWay}, for a starter that neither awaits nor catches the work: what it gives back ends with what the register holds, so a failure of the work is still reported as unhandled.
 * @param owner the pool the work is of
 * @param name what the work is
 * @param work the work under way
 */
export function underWayStillReported<T>(owner: object, name: string, work: Promise<T>): Promise<T | undefined> {
  return endingWith(underWay(owner, name, work), () => {});
}

/**
 * Holds `work` for `owner` until it ends, and gives back that very promise, so what awaits it goes on in the same turn as before. Its end is heard here, so a failure of it no longer counts as unhandled: the caller awaits or catches what it is given.
 * @param owner the pool the work is of
 * @param name what the work is, as a wait that gives up on it says
 * @param work the work under way
 */
export function underWay<T>(owner: object, name: string, work: Promise<T>): Promise<T> {
  const held = UNDER_WAY.get(owner) ?? new Set<WorkRecord>();
  UNDER_WAY.set(owner, held);
  const record = { name, work };
  held.add(record);
  onceEnded(work, () => { held.delete(record); });
  return work;
}

/**
 * Resolves once nothing {@link contextWorkNames} names is under way, work begun while it waits included. Never rejects.
 * @param context the pool
 */
export async function contextWorkSettled(context: PoolContext): Promise<void> {
  const { startReads, workspaceCloses, pendingMoves, claudeLogin, hostAlerts } = context;
  while (contextWorkNames(context).length > 0) await Promise.allSettled([workSettled(context), ...startReads.pending, ...workspaceCloses, ...pendingMoves.values(), claudeLogin.pending, hostAlerts.pending]);
}

/**
 * {@link workNames}, and the work the pool's context already keeps: the reads for a start, the workspace closes, the moves of tickets and the reads of the Claude login and the host alerts. PURE.
 * @param context the pool
 */
export function contextWorkNames(context: PoolContext): string[] {
  const { startReads, workspaceCloses, pendingMoves, claudeLogin, hostAlerts } = context;
  const reads = startReads.pending.values().map(() => ["a read for a start or a queued run's pass", ...startReads.reading].join(" ")).toArray();
  const closes = workspaceCloses.values().map(() => "a workspace close").toArray();
  const moves = pendingMoves.keys().map((key) => `the move of ${key} to its working state`).toArray();
  const login = claudeLogin.pending === null ? [] : ["the read of the Claude login"];
  const alerts = hostAlerts.pending === null ? [] : ["the read of the host's alerts"];
  return [...workNames(context), ...reads, ...closes, ...moves, ...login, ...alerts];
}

/**
 * Resolves once nothing is held for `owner`, work begun while it waits included. Never rejects.
 * @param owner the pool whose work it waits for
 */
export async function workSettled(owner: object): Promise<void> {
  const held = UNDER_WAY.get(owner);
  while (held !== undefined && held.size > 0) await Promise.allSettled(held.values().map(({ work }) => work));
}

/**
 * The names of the work held for `owner`.
 * @param owner the pool whose work is named
 */
export const workNames = (owner: object): string[] => UNDER_WAY.get(owner)?.values().map(({ name }) => name).toArray() ?? [];
