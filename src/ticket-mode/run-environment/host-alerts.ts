// @ts-check
/** The host's alerts in the board: the slow reads of the host, started on the tick when due and not waited for, and the alerts settled on what they last answered. */

import { hasFeatures } from "../../plugins/has-features.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { ClearAction, HostAlert, HostAlertReads,HostAlertState } from "./host-alerts.types.ts";
import { ask, attempt, heldOr,HOST_READ_MS } from "./host-alerts/bounded-reads.ts";
import { loginConditions, readingConditions, serveConditions, TMP_ENTRY_LIMIT } from "./host-alerts/conditions.ts";
import { TMP_WRITERS_WINDOW_MS } from "./host-alerts/temporary-writers.ts";
import { TemporaryHistory } from "./temporary-entry-readings.ts";

/** The least time between two reads of the host: the instance ticks every 30 s, and a request to the board wakes a tick sooner. */
export const HOST_ALERTS_EVERY_MS = 60_000;

export const newHostAlertState = (): HostAlertState => ({ at: null, reading: { tmpEntries: null, tmpWriters: null, softLockupAt: null, hangSettings: null, projectCheckouts: null }, alerts: [], since: new Map(), misses: new Map(), pending: null, tmpHistory: new TemporaryHistory() });

/**
 * Bring the host's alerts up to date, in the tick after the serves were checked: the exposure's alerts at once, and the slow reads when {@link HOST_ALERTS_EVERY_MS} has passed since the last, started and NOT waited for. The
 * tick holds the board thread's whole pass (`pass.busy`), and a listing of `/tmp` or a `journalctl` that is slow would hold every later step of it; the alerts are a banner, which can wait for a read, and the pass cannot. A read
 * is not started while the last is still out, and never throws. {@link hostAlertsSettled} waits for it.
 * A pool made without `deps.hostAlertReads` (every test; the instance passes the machine's) reads nothing of the host, and shows the exposure's alerts alone.
 * @param context the pool's context
 */
export function refreshHostAlerts(context: PoolContext): void {
  const { hostAlertReads: reads } = context.deps;
  const state = context.hostAlerts;
  settle(context);
  if (reads === undefined || !isReadDue(context)) return;
  state.pending = runThenClear(readHost(context, reads), () => {
    state.pending = null;
  });
}

/**
 * Recompute the alerts: a condition keeps the time it began at while it holds, and one that no longer holds is forgotten, so a later return begins again. Nothing is dismissed by hand, so no alert outlives its condition.
 * @param context the pool's context
 */
function settle(context: PoolContext): void {
  const { hostAlerts: state } = context;
  const conditions = [...readingConditions(state.reading, context.deps.hostAlertReads?.unitPrefix), ...serveConditions(context), ...loginConditions(context)];
  const began = state.since;
  state.since = new Map();
  state.alerts = conditions.map(({ id, sentence, at }): HostAlert => {
    const since = at ?? began.get(id) ?? context.now();
    state.since.set(id, since);
    return { id, sentence, since };
  });
}

async function runThenClear(work: Promise<void>, clear: ClearAction): Promise<void> {
  try {
    await work;
  } finally {
    clear();
  }
}

async function readHost(context: PoolContext, reads: HostAlertReads): Promise<void> {
  const { hostAlerts: state } = context;
  const startedAt = context.now();
  state.at = startedAt;
  const { reading } = state;
  const ms = readLimit(context);
  await readTemporary(context, reads, startedAt);
  reading.softLockupAt = await attempt({ state, name: "the host's kernel log", read: async () => (await reads.softLockupAt()) ?? null, previous: reading.softLockupAt, ms });
  reading.hangSettings = await attempt({ state, name: "the host's hang settings", read: () => reads.hangSettings() ?? null, previous: reading.hangSettings, ms });
  if (reads.projectCheckouts !== undefined) reading.projectCheckouts = await attempt({ state, name: "the project checkouts", read: reads.projectCheckouts, previous: reading.projectCheckouts, ms });
  settle(context);
}

/**
 * How long each read of the host is waited for in the pool `ctx`.
 * @param context the pool whose reads are waited for
 */
function readLimit(context: PoolContext): number {
  return context.deps.hostReadMs ?? HOST_READ_MS;
}

/**
 * `/tmp`'s count and, while it is over its limit, who is writing there, into `ctx`'s reading by `reads`. The count's read, `startedAt` then, also goes into the history, a failure as a failure.
 * @param context the pool whose reading is kept
 */
async function readTemporary(context: PoolContext, reads: HostAlertReads, startedAt: number): Promise<void> {
  const { hostAlerts: state } = context;
  const { reading } = state;
  const ms = readLimit(context);
  const listing = await ask(reads.tmpEntries, ms, "the host's /tmp listing");
  state.tmpHistory.keep(context.settings.stateDir, startedAt, "value" in listing ? { count: listing.value } : listing);
  reading.tmpEntries = heldOr(state, listing, reading.tmpEntries);
  const isOver = reading.tmpEntries !== null && reading.tmpEntries > TMP_ENTRY_LIMIT;
  reading.tmpWriters = isOver && hasFeatures(reads, "tmpWriters") ? await attempt({ state, name: "the host's /tmp entries of the last hour", read: () => reads.tmpWriters(context.now() - TMP_WRITERS_WINDOW_MS), previous: reading.tmpWriters, ms }) : null;
}

/**
 * Whether the slow reads are due: none is out, and {@link HOST_ALERTS_EVERY_MS} has passed since the last started (or none has). Listing `/tmp` and asking the kernel log are the costly reads, so they are not made on every tick.
 * @param given the pool's context
 * @param given.hostAlerts the host alert state
 * @param given.hostAlerts.at when the last read started, or null
 * @param given.hostAlerts.pending the read still out, or null
 * @param given.now the clock
 */
function isReadDue({ hostAlerts: { at, pending }, now }: PoolContext): boolean {
  return pending === null && (at === null || now() - at >= HOST_ALERTS_EVERY_MS);
}

/**
 * Settles once the host read that {@link refreshHostAlerts} last started has answered and the alerts are settled on it (at once when none is out). Never rejects.
 * @param context the pool's context
 */
export const hostAlertsSettled = (context: PoolContext): Promise<void> => context.hostAlerts.pending ?? Promise.resolve();
