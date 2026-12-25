/** A running run's start and safety dialogs, answered without holding the loop, and a new-ticket run's start dialog answered the same way. */
// @ts-check

import { wasJustLooked, runPlace } from "../pool/pool-state.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import { answerStartDialog } from "../pool-start/pool-start.ts";
import { declineSafetyPrompt, readPane } from "../pool-resume/pool-decline.ts";
import type { PaneRead } from "../pool-resume/pool-decline.types.ts";
import { dialogGone, isHeldForPass, restartOnDialog } from "../pool-resume/pool-dialog-restart.ts";
import type { PanePrompt } from "../pane-screen/safety-prompt.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { type RunWatch, stillRunning } from "./run-state.ts";

/** What a running run's pane read: the read itself or null, and the dialog in it or null. */
export type RunDialogs = { read: PaneRead | null; prompt: PanePrompt | null };

/**
 * A running run's dialogs, answered without holding the loop: a start dialog for a sitting agent, then a Claude Code safety prompt is answered No and the agent
 * told why, any other is left for a person, with its first line (A11-174). Null when the run is answered, ended or left.
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param seen the pane's status as it was read
 * @returns what the pane read, or null when the run's watch ends here
 */
export async function answerRunDialogs(ctx: PoolContext, run: RunWatch, seen: string): Promise<RunDialogs | null> {
  const sitting = !["working", "idle", "done"].includes(seen);
  if (sitting && await answerStartDialog(ctx, runPlace(ctx, run.entry))) { dialogGone(ctx, run.entry); return null; }
  const read = sitting ? await readPane(ctx, runPlace(ctx, run.entry)) : null;
  const prompt = read?.read === "shown" ? read.prompt : null;
  if (prompt !== null && await declineOnce(ctx, run, prompt)) { dialogGone(ctx, run.entry); return null; }
  const onDialog = run.quick ? isHeldForPass : restartOnDialog;
  if (!stillRunning(ctx, run.entry.ticket.key) || onDialog(ctx, run.entry, prompt)) return null;
  return { read, prompt };
}

/**
 * Declines the safety prompt `prompt` of `run` in the pool `ctx` ({@link declineSafetyPrompt}). The same command declined a moment ago, still on screen when a quick look reads it or after a quick look declined it, is left alone: it is not pressed
 * or counted again (HEY-281). True when the watch ends here.
 */
async function declineOnce(ctx: PoolContext, run: RunWatch, prompt: PanePrompt): Promise<boolean> {
  if (prompt.kind === "safety" && justDeclined(ctx, run, prompt.command)) return true;
  const declined = await declineSafetyPrompt(ctx, run.entry, { place: runPlace(ctx, run.entry), prompt });
  if (declined && run.quick) ctx.looks.declined.set(run.name, ctx.now());
  return declined;
}

/** Whether the prompt on `command`, on the pane of `run` in the pool `ctx`, was declined so lately that reading it again is the same dialog: by any watch when a quick look reads it, else by a quick look (HEY-281). */
function justDeclined(ctx: PoolContext, run: RunWatch, command: string): boolean {
  const declined = ctx.store.get().entries.find((e) => e.ticket.key === run.entry.ticket.key)?.declined;
  if (declined?.command !== command) return false;
  return wasJustLooked(run.quick ? declined.at : ctx.looks.declined.get(run.name), ctx.now());
}

/**
 * A run's start dialog, answered without holding the loop (A11-282): the misses and starts the status reads, and the dialog of a sitting run answered.
 * @param ctx the pool
 * @param place where the run's files live
 * @param seen the pane's status as it was read
 * @returns whether the run's watch ends here, its dialog answered
 */
export async function dialogAnswered(ctx: PoolContext, place: RunPlace, seen: string): Promise<boolean> {
  ctx.misses.delete(place.name);
  if (["working", "idle", "done"].includes(seen)) ctx.startedHere.delete(place.name);
  return !["working", "idle", "done"].includes(seen) && await answerStartDialog(ctx, place);
}
