// @ts-check
/**
 * The board's figures, sent once a minute to `tickets.monitoring.metrics` (HEY-338). They are read from what the board already holds: no tracker, code host or herdr is asked. With them go those of "How work flows" (HEY-497). With no `metrics` nothing is done.
 */
import { availableParallelism, hostname, loadavg } from "node:os";

import { boardUse } from "../board-use/board-use.ts";
import { sendSamples } from "../failure-alerts/remote-write.ts";
import { reviewersUnderWay } from "../host-pressure/pool-fit.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { isDraining, isRebootHeld } from "../pool-start/pool-drain.ts";
import { PREFLIGHT_FAILING } from "../pool-start/pool-start.ts";
import { triageFigureReads } from "../triage/board/seen/seen.ts";
import { boardUseFigures } from "./board-use-figures.ts";
import { sentNames } from "./budget-figures.ts";
import { boardFigures, triageFigures } from "./figures.ts";
import type { FigureReads, SentNames } from "./figures.types.ts";
import { flowFigures } from "./flow-figures.ts";
import { flowReadsOf } from "./flow-reads.ts";

/** The boards whose last send failed, so a failure is logged once until one gets through. */
const unsent = new WeakSet<PoolContext>();

/** The names each board's last send that got through left above 0. */
const lastNames = new WeakMap<PoolContext, SentNames>();

/**
 * Send the figures of the board of `context` to the store its settings name, if they name one. Never rejects.
 * @param context the board
 */
export async function publishBoardFigures(context: PoolContext): Promise<void> {
  const metrics = context.settings.monitoring?.metrics ?? null;
  if (metrics !== null) await trySend(context, metrics);
}

/**
 * Send the figures of the board of `context` to `metrics`, saying a failure once until one gets through.
 * @param context the board
 * @param metrics the store to send to
 */
async function trySend(context: PoolContext, metrics: string): Promise<void> {
  try {
    await send(context, metrics);
  } catch (error) {
    if (!unsent.has(context)) log(`monitoring: the board's figures could not be sent to ${metrics}: ${messageOf(error)}`);
    unsent.add(context);
  }
}

/**
 * Send the figures of the board of `context` to `metrics`, and keep the names that got through.
 * @param context the board
 * @param metrics the store to send to
 */
async function send(context: PoolContext, metrics: string): Promise<void> {
  const host = hostname();
  const own = boardUseFigures(host, context.deps.boardLoad?.().serviceCpuUsec, boardUse());
  const samples = [...boardFigures(host, readsOf(context)), ...flowFigures(host, flowReadsOf(context)), ...own];
  const triage = await triageFigureReads({ stateDir: context.settings.stateDir, settings: context.settings.triage, now: context.now() }, log);
  if (triage !== null) samples.push(...triageFigures(host, triage));
  await sendSamples(metrics, samples, context.now());
  lastNames.set(context, sentNames(samples));
  unsent.delete(context);
}

/**
 * What the figures of the board of `context` are read from now. The load is the one `fill` judges by.
 * @param context the board
 */
function readsOf(context: PoolContext): FigureReads {
  const { load, cores } = context.deps.load?.() ?? { load: loadavg()[0], cores: availableParallelism() };
  const isStartShut = isDraining(context) || isRebootHeld(context) || context.fillState.holdReason() === PREFLIGHT_FAILING;
  return { queue: context.store.get(), now: context.now(), load, cores, reviewing: reviewersUnderWay(context), isStartShut,
    host: context.deps.hostView?.(), waits: context.deps.budgetWaits?.() ?? [], earlier: lastNames.get(context) ?? new Map() };
}
