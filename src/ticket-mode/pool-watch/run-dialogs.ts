/** A running run's start and safety dialogs, answered without holding the loop, and a new-ticket run's start dialog answered the same way. */
// @ts-check

import { runPlace, wasJustLooked } from "../pool/pool-state.ts";
import { answerStartDialog } from "../pool-start/pool-start.ts";
import { answerResumeMenu, noResumeMenu, watchesResumeMenu } from "../pool-resume/resume-menu.ts";
import { declineSafetyPrompt, readPane } from "../pool-resume/pool-decline.ts";
import { dialogGone, restartOnDialog } from "../pool-resume/pool-dialog-restart.ts";
import { isHeldForPass as heldForPass } from "../pool-resume/pool-dialog-restart.ts";
import type { RunWatch } from "./run-state.ts";
import { stillRunning } from "./run-state.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { PaneRead } from "../pool-resume/pool-decline.types.ts";
import type { PanePrompt } from "../pane-screen/safety-prompt.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

/** What a running run's pane read: the read itself or null, and the dialog in it or null. `lane` is set on a resume menu the board could not answer, which waits for a person. */
export type RunDialogs = { read: PaneRead | null; prompt: PanePrompt | null; lane?: true };

/**
 * A running run's dialogs, answered without holding the loop: a start dialog for a sitting agent, then a Claude Code safety prompt is answered No and the agent
 * told why, Claude Code's resume menu is answered with its summary (HEY-398), any other is left for a person, with its first line (A11-174). Null when the run is answered, ended or left.
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param seen the pane's status as it was read
 * @returns what the pane read, or null when the run's watch ends here
 */
export async function answerRunDialogs(ctx: PoolContext, run: RunWatch, seen: string): Promise<RunDialogs | null> {
  const sitting = !["working", "idle", "done"].includes(seen);
  if (sitting && await answerStartDialog(ctx, runPlace(ctx, run.entry))) { dialogGone(ctx, run.entry); return null; }
  const { read, shown } = await dialogPane(ctx, run, { seen, sitting });
  if (shown?.kind === "resume-menu" && run.entry.talk !== true) return onMenu(ctx, run, { read, prompt: shown });
  if (read?.read === "shown") noResumeMenu(ctx, run.name);
  if (!sitting && unreadInLane(run, read)) return null;
  return leftForPerson(ctx, run, sitting ? { read, prompt: shown } : { read: null, prompt: null });
}

/** The dialog in `dialogs` of `run` in the pool `ctx` that is no start dialog and no resume menu: a safety prompt is declined, and what a person is to see is answered, or null when the watch ends here. */
async function leftForPerson(ctx: PoolContext, run: RunWatch, dialogs: RunDialogs): Promise<RunDialogs | null> {
  const { prompt } = dialogs;
  if (prompt !== null && await declineOnce(ctx, run, prompt)) { dialogGone(ctx, run.entry); return null; }
  const onDialog = run.quick ? heldForPass : restartOnDialog;
  if (!stillRunning(ctx, run.entry.ticket.key) || onDialog(ctx, run.entry, prompt)) return null;
  return dialogs;
}

/** The pane of `run` in the pool `ctx` as `how` it was seen, read when it may sit on a dialog or is watched for the resume menu: the read, and the dialog in it. */
async function dialogPane(ctx: PoolContext, run: RunWatch, how: Readonly<{ seen: string; sitting: boolean }>): Promise<{ read: PaneRead | null; shown: PanePrompt | null }> {
  const watched = how.seen !== "working" && watchesResumeMenu(ctx, run.name);
  const read = how.sitting || watched ? await readPane(ctx, runPlace(ctx, run.entry)) : null;
  return { read, shown: read?.read === "shown" ? read.prompt : null };
}

/** Whether the pane of `run`, which waits for a person, could not be `read`: nothing says its menu is gone, so the pass leaves it as it is. */
const unreadInLane = (run: RunWatch, read: PaneRead | null): boolean => read?.read === "failed" && run.entry.waiting === true;

/** A `run` of the pool `ctx` whose pane shows the resume menu, as `dialogs` read it: answered, so the watch ends here for this pass, or left for a person with what was read. */
async function onMenu(ctx: PoolContext, run: RunWatch, dialogs: RunDialogs): Promise<RunDialogs | null> {
  dialogGone(ctx, run.entry);
  const answer = await answerResumeMenu(ctx, run.entry);
  return answer === "lane" && stillRunning(ctx, run.entry.ticket.key) ? { ...dialogs, lane: true } : null;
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
