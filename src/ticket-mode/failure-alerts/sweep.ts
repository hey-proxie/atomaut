// @ts-check
/**
 * The board's side of the monitoring stack (HEY-289), once for each tracker refresh: the alerts firing in Grafana and the failed units (HEY-330, `units-down/`) replace the `failure-alerts` list of the board's
 * signals, and the board's counts of its calls to other services are sent to the store. A board that reads the store through the read door says once per start whether it can (HEY-592). With no `tickets.monitoring` it makes no request, and lists only its own host's failed units.
 * @module
 */
import { hostname } from "node:os";

import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { loopHoldRecord } from "../loop-holds/record.ts";
import { sayStoreRead } from "../monitoring-read/start-line.ts";
import { CALL_SERVICES } from "../outside-calls/call-outcomes.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { MonitoringSettings } from "../settings/monitoring-settings.types.ts";
import { sayGoneUnits } from "../units-down/gone-units.ts";
import { downTarget } from "../units-down/items.ts";
import { unitItems } from "../units-down/sync.ts";
import { alertSignals, firingAlerts } from "./grafana.ts";
import { sendSamples } from "./remote-write.ts";
import type { Sample } from "./remote-write.types.ts";
import { withoutRemovedUnits } from "./removed-units.ts";
import type { Board, Stack } from "./sweep.types.ts";

/** How long the last items stand while Grafana cannot be read, before one item says so. */
export const UNREAD_AFTER_MS = 3_600_000;
const SOURCE = "failure-alerts";

/** Since when each part of a board's stack has failed, so that a failure is logged once and its hour is counted. A restart forgets it, and starts the hour again. */
const unreadSince = new WeakMap<Board, number>();
const unsent = new WeakSet<Board>();
const readSaid = new WeakSet<Board>();

/**
 * Write the board's alert items and failed units, say which of its host's failed units are gone, and send its counts.
 * @param context the board
 */
export async function syncFailureAlerts(context: Board): Promise<void> {
  const { monitoring } = context.settings;
  await Promise.all([syncItems(context, monitoring), sayGoneUnits(context), sendCounts(context, monitoring), sayOnceRead(context, monitoring)]);
}

/** At the first refresh of `context`'s board, say whether it can read through the door: only with `metrics` and no `logs` in `monitoring` is there one to read. */
async function sayOnceRead(context: Board, monitoring: MonitoringSettings | null): Promise<void> {
  const { logs = null, metrics = null } = monitoring ?? {};
  if (logs !== null || metrics === null || readSaid.has(context)) return;
  readSaid.add(context);
  await sayStoreRead({ address: metrics, now: context.now() });
}

/** Write the items of `context`'s board, with the stack `monitoring` names. One failure is one item: an alert that says a unit listed as failed has failed is left out. */
async function syncItems(context: Board, monitoring: MonitoringSettings | null): Promise<void> {
  const [alerts, units] = await Promise.all([alertItems(context, monitoring), unitItems(context, monitoring?.logs ?? null)]);
  const listedDown = new Set(units.map(({ target }) => `${target?.slice(downTarget().length)} unit-failed`));
  write(context.settings.stateDir, [...alerts.filter(({ target = "" }) => !listedDown.has(target)), ...units]);
}

/** The items of what `monitoring`'s Grafana says fires now, or, with a note on `context`, what stands while it cannot be read. */
async function alertItems(context: Board, monitoring: MonitoringSettings | null): Promise<BoardSignal[]> {
  const { grafana = null, tokenFile = null, logs = null } = monitoring ?? {};
  return grafana === null || tokenFile === null ? [] : readAlerts(context, { grafana, tokenFile, logs });
}

/** The items of what `stack`'s Grafana says fires now, or, with a note on `context`, what stands while it cannot be read. */
async function readAlerts(context: Board, stack: Stack): Promise<BoardSignal[]> {
  try {
    return await firingItems(context, stack);
  } catch (error) {
    return noteUnread(context, stack.grafana, error);
  }
}

async function firingItems(context: Board, stack: Stack): Promise<BoardSignal[]> {
  const firing = await firingAlerts(stack);
  unreadSince.delete(context);
  const alerts = await withoutRemovedUnits(firing, { logs: stack.logs, now: context.now(), board: context });
  return alertSignals(alerts, actWords(stack.grafana));
}

const actWords = (grafana: string): string =>
  `open ${grafana}/d/hosts-and-failures (or run \`atomaut errors\`) to read its lines; then find the ticket that fixes it (search_tickets), or file one (file_ticket)`;

/**
 * The last alert items of `context`'s board while `grafana` has not been read for under {@link UNREAD_AFTER_MS}, logging the first `error`; after that, one item says so in their place.
 */
function noteUnread(context: Board, grafana: string, error: unknown): BoardSignal[] {
  const since = unreadSince.get(context);
  if (since === undefined) startUnread(context, `monitoring: the alerts could not be read from ${grafana}: ${messageOf(error)}`);
  else if (context.now() - since >= UNREAD_AFTER_MS) return [unreadItem(grafana, since, error)];
  return lastAlertItems(context.settings.stateDir);
}

/** The items of alerts listed in `stateDirectory`: the failed units' are read again at every refresh, so they are not kept here. */
const lastAlertItems = (stateDirectory: string): BoardSignal[] => loadSignals(stateDirectory).filter(({ kind, target }) => kind === "failure-repeats" && !target?.startsWith(downTarget()));

/** Count the hour of `context`'s unread Grafana from now, and say `line` once. */
function startUnread(context: Board, line: string): void {
  unreadSince.set(context, context.now());
  log(line);
}

/** The one item of a `grafana` not read since `since`, for `error`. */
const unreadItem = (grafana: string, since: number, error: unknown): BoardSignal => ({ kind: "failure-repeats", key: null, since, target: "monitoring-unread",
  reason: `the monitoring alerts have not been read from ${grafana} since ${new Date(since).toISOString().slice(11, 16)}Z (${messageOf(error)}), so no failure is listed`,
  act: "check that Grafana runs and that tickets.monitoring names its address and token file (docs/guide/monitoring.md)" });

const isListed = (stateDirectory: string): boolean => loadSignals(stateDirectory).some(({ kind }) => kind === "failure-repeats");

/** Write `signals` as this source's list in `stateDirectory`. Nothing is written while nothing is, and was not, listed; an empty list drops what an earlier setting left. */
function write(stateDirectory: string, signals: readonly BoardSignal[]): void {
  if (signals.length > 0 || isListed(stateDirectory)) setSignals(stateDirectory, SOURCE, signals);
}

async function sendCounts(context: Board, monitoring: MonitoringSettings | null): Promise<void> {
  const metrics = monitoring?.metrics ?? null;
  if (metrics === null) return;
  return trySend(context, metrics);
}

/** Send the counts of `context` to `metrics`, saying a failure once until one gets through. */
async function trySend(context: Board, metrics: string): Promise<void> {
  try {
    await sendSamples(metrics, countsOf(context), context.now());
    unsent.delete(context);
  } catch (error) {
    if (!unsent.has(context)) log(`monitoring: the board's counts could not be sent to ${metrics}: ${messageOf(error)}`);
    unsent.add(context);
  }
}

/** The board's calls and failed calls of the last hour (`calls`), by service, and its thread's holds of the last hour, when they are watched. */
function countsOf({ calls }: Board): Sample[] {
  const figures = calls.figures();
  const host = hostname();
  const sent = CALL_SERVICES.flatMap((service) => [
    { labels: { __name__: "atomaut_calls_last_hour", host, service }, value: figures[service].calls },
    { labels: { __name__: "atomaut_call_failures_last_hour", host, service }, value: figures[service].failures },
  ]);
  return [...sent, ...holdCounts(host)];
}

function holdCounts(host: string): Sample[] {
  const holds = loopHoldRecord.figures();
  if (holds === undefined) return [];
  return [
    { labels: { __name__: "atomaut_loop_holds_last_hour", host }, value: holds.lastHour },
    { labels: { __name__: "atomaut_loop_hold_longest_ms_last_hour", host }, value: holds.longestMs },
    ...loopHoldRecord.heldByCall().map(({ heldBy, ms }) => ({ labels: { __name__: "atomaut_loop_hold_over_2s_longest_ms", host, held_by: heldBy }, value: ms })),
  ];
}
