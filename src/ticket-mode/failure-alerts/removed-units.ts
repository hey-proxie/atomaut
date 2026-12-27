/**
 * A unit the auto-update service removed leaves no failure behind (HEY-340). Grafana's "stays failed" alert ends at the unit's next start or success, and a removed unit has neither, so it would stand until the unit's
 * lines age out. The board asks the log store which units that service's update removed, and leaves their alerts out. It does the same for the units each host's board says are gone from it (HEY-454).
 * @module
 */
import { log, messageOf } from "../pool/pool-state.ts";
import { goneUnitsOf } from "../units-down/gone-units.ts";
import { goneLines, lastFailures, removals } from "../units-down/store.ts";
import type { UnitAt } from "../units-down/store.types.ts";
import { isName } from "./errors.ts";
import type { Alert } from "./grafana.types.ts";
import type { Ask, KnownStoreAsk, UnitKey } from "./removed-units.types.ts";

/** How far back a removal counts: the range of the alert it ends. */
const REMOVAL_AGE_MS = 3 * 86_400_000;

/** Who has said that the store could not be read, so that it is said once until a read works. */
const unread = new WeakSet<object>();

const isUnitFailed = ({ labels }: Alert): boolean => labels.kind === "unit-failed" && isName(labels.unit ?? "");

const keyOf = ({ host, unit }: UnitKey): string => `${host} ${unit}`;

/**
 * `alerts` without the `unit-failed` ones of a unit that its host's update removed, or its host's board says is gone, and that has not failed since. All of them stand when there is no store, or it does not answer.
 * @param alerts the firing alerts
 * @param ask the store, the time and the board
 * @param ask.logs the log store's address, or null
 * @param ask.now the time now, in ms
 * @param ask.board whom an unread store is said once for
 */
export async function withoutRemovedUnits(alerts: readonly Alert[], { logs, now, board }: Ask): Promise<readonly Alert[]> {
  const units = [...new Set(alerts.filter(isUnitFailed).map(({ labels }) => labels.unit))];
  return logs === null || units.length === 0 ? alerts : standingAlerts(alerts, units, { logs, now, board });
}

/** `alerts` without those of the gone ones among `units`, or all of them when the store `ask` names cannot be read, which is logged once until a read works. */
async function standingAlerts(alerts: readonly Alert[], units: readonly string[], ask: KnownStoreAsk): Promise<readonly Alert[]> {
  try {
    return await readStanding(alerts, units, ask);
  } catch (error) {
    noteUnread(ask, error);
    return alerts;
  }
}

async function readStanding(alerts: readonly Alert[], units: readonly string[], { logs, now, board }: KnownStoreAsk): Promise<readonly Alert[]> {
  const gone = await goneUnits(logs, units, now - REMOVAL_AGE_MS);
  unread.delete(board);
  return alerts.filter((alert) => !isUnitFailed(alert) || !gone.has(keyOf(alert.labels)));
}

function noteUnread({ logs, board }: Ask, error: unknown): void {
  if (!unread.has(board)) log(`monitoring: the removed units could not be read from ${logs}, so their alerts stand: ${messageOf(error)}`);
  unread.add(board);
}

/** The host and unit of each of `units` that the store at `logs` says was removed, or is gone from its host, since `sinceMs`, with no failure after the newest time it says so. */
async function goneUnits(logs: string, units: readonly string[], sinceMs: number): Promise<ReadonlySet<string>> {
  const [updated, said] = await Promise.all([removals(logs, units, sinceMs), goneLines(logs, sinceMs)]);
  const removed = newestByUnit([...updated, ...goneUnitsOf(said).filter(({ unit }) => units.includes(unit))]);
  if (removed.size === 0) return new Set();
  const failed = newestByUnit(await lastFailures(logs, units, sinceMs));
  return new Set([...removed].filter(([key, at]) => (failed.get(key) ?? 0) <= at).map(([key]) => key));
}

/** The newest time of each host's unit in `said`. PURE. */
function newestByUnit(said: readonly UnitAt[]): Map<string, number> {
  const newest = new Map<string, number>();
  for (const each of said) {
    const key = keyOf(each);
    newest.set(key, Math.max(each.at, newest.get(key) ?? 0));
  }
  return newest;
}
