/** A running run's start and safety dialogs, answered without holding the loop, and a new-ticket run's start dialog answered the same way. */
// @ts-check

import { justLooked, runPlace } from "../pool/pool-state.ts";
import { type RunPlace } from "../pool/pool-paths.ts";
import { didAnswerStartDialog } from "../pool-start/pool-start.ts";
import { declineSafetyPrompt, readPane } from "../pool-resume/pool-decline.ts";
import { dialogGone, heldForPass, restartOnDialog } from "../pool-resume/pool-dialog-restart.ts";
import { type PanePrompt } from "../pane-screen/safety-prompt.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { isStillRunning } from "./run-state.ts";
import type { RunWatch } from "./run-state.types.ts";
import type { RunDialogs } from "./run-dialogs.types.ts";


/**
 * A running run's dialogs, answered without holding the loop: a start dialog for a sitting agent, then a Claude Code safety prompt is answered No and the agent
 * told why, any other is left for a person, with its first line (A11-174). Null when the run is answered, ended or left.
 * @param context the pool
 * @param run the run as the queue holds it
 * @param seen the pane's status as it was read
 * @returns what the pane read, or null when the run's watch ends here
 */
export async function answerRunDialogs(context: PoolContext, run: RunWatch, seen: string): Promise<RunDialogs | null> {
  const isSitting = !["working", "idle", "done"].includes(seen);
  if (isSitting && await didAnswerStartDialog(context, runPlace(context, run.entry))) { dialogGone(context, run.entry); return null; }
  const read = isSitting ? await readPane(context, runPlace(context, run.entry)) : null;
  const prompt = read?.read === "shown" ? read.prompt : null;
  if (prompt !== null && await didDeclineOnce(context, run, prompt)) { dialogGone(context, run.entry); return null; }
  const onDialog = run.quick ? heldForPass : restartOnDialog;
  if (!isStillRunning(context, run.entry.ticket.key) || onDialog(context, run.entry, prompt)) return null;
  return { read, prompt };
}

/**
 * Declines the safety prompt `prompt` of `run` in the pool `context` ({@link declineSafetyPrompt}). The same command declined a moment ago, still on screen when a quick look reads it or after a quick look declined it, is left alone: it is not pressed
 * or counted again (HEY-281). True when the watch ends here.
 */
async function didDeclineOnce(context: PoolContext, run: RunWatch, prompt: PanePrompt): Promise<boolean> {
  if (prompt.kind === "safety" && wasJustDeclined(context, run, prompt.command)) return true;
  const declined = await declineSafetyPrompt(context, run.entry, { place: runPlace(context, run.entry), prompt });
  if (declined && run.quick) context.looks.declined.set(run.name, context.now());
  return declined;
}

/** Whether the prompt on `command`, on the pane of `run` in the pool `context`, was declined so lately that reading it again is the same dialog: by any watch when a quick look reads it, else by a quick look (HEY-281). */
function wasJustDeclined(context: PoolContext, run: RunWatch, command: string): boolean {
  const declined = context.store.get().entries.find((each) => each.ticket.key === run.entry.ticket.key)?.declined;
  if (declined?.command !== command) return false;
  return justLooked(run.quick ? declined.at : context.looks.declined.get(run.name), context.now());
}

/**
 * A run's start dialog, answered without holding the loop (A11-282): the misses and starts the status reads, and the dialog of a sitting run answered.
 * @param context the pool
 * @param place where the run's files live
 * @param seen the pane's status as it was read
 * @returns whether the run's watch ends here, its dialog answered
 */
export async function wasDialogAnswered(context: PoolContext, place: RunPlace, seen: string): Promise<boolean> {
  context.misses.delete(place.name);
  if (["working", "idle", "done"].includes(seen)) context.startedHere.delete(place.name);
  return !["working", "idle", "done"].includes(seen) && await didAnswerStartDialog(context, place);
}
