// @ts-check
/**
 * The board's figures, sent once a minute to `tickets.monitoring.metrics` (HEY-338). They are read from what the board already holds: no tracker, code host or herdr is asked. With no `metrics` nothing is done.
 */
import { availableParallelism, hostname, loadavg } from "node:os";
import { sendSamples } from "../failure-alerts/remote-write.ts";
import { reviewersUnderWay } from "../host-pressure/pool-fit.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { isDraining, isRebootHeld } from "../pool-start/pool-drain.ts";
import { PREFLIGHT_FAILING } from "../pool-start/pool-start.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { boardFigures, type FigureReads } from "./figures.ts";

/** The boards whose last send failed, so a failure is logged once until one gets through. */
const unsent = new WeakSet<PoolContext>();

/** Send the figures of the board of `ctx` to the store its settings name, if they name one. Never rejects. */
export async function publishBoardFigures(ctx: PoolContext): Promise<void> {
  const metrics = ctx.settings.monitoring?.metrics ?? null;
  if (metrics !== null) await trySend(ctx, metrics);
}

/** Send the figures of the board of `ctx` to `metrics`, saying a failure once until one gets through. */
async function trySend(ctx: PoolContext, metrics: string): Promise<void> {
  try {
    await sendSamples(metrics, boardFigures(hostname(), readsOf(ctx)), ctx.now());
    unsent.delete(ctx);
  } catch (error) {
    if (!unsent.has(ctx)) log(`monitoring: the board's figures could not be sent to ${metrics}: ${messageOf(error)}`);
    unsent.add(ctx);
  }
}

/** What the figures of the board of `ctx` are read from now. The load is the one `fill` judges by. */
function readsOf(ctx: PoolContext): FigureReads {
  const { load, cores } = ctx.deps.load?.() ?? { load: loadavg()[0]!, cores: availableParallelism() };
  const isStartShut = isDraining(ctx) || isRebootHeld(ctx) || ctx.fillState.holdReason() === PREFLIGHT_FAILING;
  return { queue: ctx.store.get(), now: ctx.now(), load, cores, reviewing: reviewersUnderWay(ctx), isStartShut };
}
