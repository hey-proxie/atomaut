/**
 * The port's side of the second engine (HEY-397): the engine a start runs on, the hold a limit message puts on one, what each seat's reviewer is told of its engine, and what it was started with.
 */
import { join } from "node:path";

import { chooseEngine, claudeModelFor, codexHoldUntil, UNKNOWN_HOLD_MS } from "../engine/engine-choice.ts";
import type { EngineChoice } from "../engine/engine-choice.types.ts";
import { holdEngine, keepSeat, readEngines, seatEngineAt } from "../engine/engine-state.ts";
import type { SeatEngine } from "../engine/engine-state.types.ts";
import { engineLine, engineWords } from "../engine/engine-words.ts";
import type { Engine } from "../engine/index.types.ts";
import type { SeatLabelHead } from "../index.types.ts";
import type { EngineOrder, ModelFacts, ModelOrder } from "./engines.types.ts";
import { nowOf } from "./port-context.ts";
import type { Context } from "./port-context.types.ts";

/**
 * The engine a start runs on now, or why none may: Codex where the port has no second engine.
 * @param context the port's state
 */
export async function engineForStart(context: Context): Promise<EngineChoice> {
  const { engines } = context.seams;
  if (engines === undefined) return { engine: "codex" };
  const limits = await engines.readLimits();
  const now = nowOf(context);
  return chooseEngine({ spent: context.helpers.codex.spentWindows(limits, now), holds: readEngines(engines.file).holds, fallback: context.settings.fallbackEngine === "claude", now });
}

/**
 * The model a start names for its engine: Claude's is chosen against the models that wrote the change, and Codex's is named only for a replacement on the fallback model.
 * @param engine the engine the start runs on
 * @param models the authors' models and the fallback model, when this start is on it
 * @param models.authorModels the models that wrote the change, the run's first
 * @param models.fallbackModel the Codex model of a replacement
 */
export const modelOrderOf = (engine: Engine, { authorModels, fallbackModel }: ModelFacts): ModelOrder => {
  if (engine === "claude") return { model: claudeModelFor(authorModels) };
  return fallbackModel === undefined ? {} : { model: fallbackModel };
};

/**
 * What a Claude start adds to the gate's order: its engine, and the tickets' state folder, which its reviewer may not read. Nothing for Codex.
 * @param context the port's state
 * @param engine the engine the start runs on
 */
export function engineOrderOf(context: Context, engine: Engine): EngineOrder {
  const { engines } = context.seams;
  return engine === "claude" && engines !== undefined ? { engine, hidden: join(engines.file.stateDir, "tickets") } : {};
}

/**
 * What the prompt of a reviewer adds for its engine, or nothing where the port has no second engine or does not know the seat's.
 * @param context the port's state
 * @param seat the reviewer's engine and model, when known
 */
export const promptEngineWords = (context: Context, seat: Pick<SeatEngine, "engine" | "model"> | null): string =>
  (seat === null || context.seams.engines === undefined ? "" : engineWords(seat.engine, seat.model));

/**
 * Keeps what the reviewer of the seat `label` was started with.
 * @param context the port's state
 * @param label the seat's label
 * @param seat the head, engine and model
 */
export function keepSeatEngine(context: Context, label: string, seat: SeatEngine): void {
  if (context.seams.engines !== undefined) keepSeat(context.seams.engines.file, label, seat);
}

/**
 * The reviewer kept for the seat `label` at `head`, or null when the port has no second engine or kept none.
 * @param context the port's state
 * @param label the seat's label
 * @param head the head asked about
 */
export const seatEngineOf = (context: Context, label: string, head: string): SeatEngine | null =>
  (context.seams.engines === undefined ? null : seatEngineAt(context.seams.engines.file, label, head));

/**
 * The line that says which engine wrote the verdict of the seat `label` at `head`, or null when the port kept none.
 * @param context the port's state
 * @param label the seat's label
 * @param head the head reviewed
 */
export function engineLineOf(context: Context, label: string, head: string): string | null {
  const seat = seatEngineOf(context, label, head);
  return seat === null ? null : engineLine(seat.engine, seat.model);
}

/**
 * Holds `engine` after its limit message, seen now: Codex until the reset on record, Claude for an hour. Whether the port has a second engine to start the review again on.
 * @param context the port's state
 * @param engine the engine whose pane showed the message
 * @param seat the label and head of the reviewer whose pane it is
 * @param seat.label its seat's label
 * @param seat.head the head it reviews
 */
export async function holdSpentEngine(context: Context, engine: Engine, seat: SeatLabelHead): Promise<boolean> {
  const { engines } = context.seams;
  if (engines === undefined) return false;
  const now = nowOf(context);
  const until = engine === "codex" ? codexHoldUntil(context.helpers.codex.spentWindows(await engines.readLimits(), now), now) : now + UNKNOWN_HOLD_MS;
  holdEngine(engines.file, engine, { until, seat });
  return context.settings.fallbackEngine === "claude";
}
