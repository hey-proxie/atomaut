/** A running run's start and safety dialogs, answered without holding the loop, and a new-ticket run's start dialog answered the same way. */
// @ts-check

import type { PanePrompt } from "../../pane-screen/safety-prompt.types.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { RunPlace } from "../../pool/pool-paths.types.ts";
import { runPlace, wasJustLooked } from "../../pool/pool-state.ts";
import { declineSafetyPrompt, readPane } from "../../pool-resume/pool-decline.ts";
import type { PaneRead } from "../../pool-resume/pool-decline.types.ts";
import { dialogGone, isHeldForPass, restartOnDialog } from "../../pool-resume/pool-dialog-restart.ts";
import { answerResumeMenu, noResumeMenu, watchesResumeMenu } from "../../pool-resume/resume-menu.ts";
import { didAnswerStartDialog } from "../../pool-start/pool-start.ts";
import { isStillRunning } from "../run-state.ts";
import type { RunWatch } from "../run-state.types.ts";
import type { RunDialogs, SeenPane, ShownPane } from "./run-dialogs.types.ts";
import { isPromptBehindWorking } from "./working-screens.ts";


/**
 * A running run's dialogs, answered without holding the loop: a start dialog for a sitting agent, then a Claude Code safety prompt is answered No and the agent
 * told why, Claude Code's resume menu is answered with its summary (HEY-398), any other is left for a person, with its first line (A11-174). Null when the run is answered, ended or left.
 * A run listed as blocked over a working pane (HEY-427) whose second read shows no prompt is left for this pass: the prompt went, or the pane could not be read.
 * @param context the pool
 * @param run the run as the queue holds it
 * @param seen the pane's status as it was read
 * @returns what the pane read, or null when the run's watch ends here
 */
export async function answerRunDialogs(context: PoolContext, run: RunWatch, seen: string): Promise<RunDialogs | null> {
  const isSitting = !["working", "idle", "done"].includes(seen);
  if (isSitting && await didAnswerStartDialog(context, runPlace(context, run.entry))) { dialogGone(context, run.entry); return null; }
  const { read, shown } = await dialogPane(context, run, { seen, sitting: isSitting });
  if (isSitting && shown === null && isPromptBehindWorking(context, run.name)) return null;
  if (shown?.kind === "resume-menu" && run.entry.talk !== true) return onMenu(context, run, { read, prompt: shown });
  if (read?.read === "shown") noResumeMenu(context, run.name);
  if (!isSitting && isUnreadInLane(run, read)) return null;
  return leftForPerson(context, run, isSitting ? { read, prompt: shown } : { read: null, prompt: null });
}

/** The dialog in `dialogs` of `run` in the pool `context` that is no start dialog and no resume menu: a safety prompt is declined, and what a person is to see is answered, or null when the watch ends here. */
async function leftForPerson(context: PoolContext, run: RunWatch, dialogs: RunDialogs): Promise<RunDialogs | null> {
  const { prompt } = dialogs;
  if (prompt !== null && await didDeclineOnce(context, run, prompt)) { dialogGone(context, run.entry); return null; }
  const onDialog = run.quick ? isHeldForPass : restartOnDialog;
  if (!isStillRunning(context, run.entry.ticket.key) || onDialog(context, run.entry, prompt)) return null;
  return dialogs;
}

/** The pane of `run` in the pool `context` as `how` it was seen, read when it may sit on a dialog or is watched for the resume menu: the read, and the dialog in it. */
async function dialogPane(context: PoolContext, run: RunWatch, how: SeenPane): Promise<ShownPane> {
  const isWatched = how.seen !== "working" && watchesResumeMenu(context, run.name);
  const read = isWatched || how.sitting ? await readPane(context, runPlace(context, run.entry)) : null;
  return { read, shown: read?.read === "shown" ? read.prompt : null };
}

/** Whether the pane of `run`, which waits for a person, could not be `read`: nothing says its menu is gone, so the pass leaves it as it is. */
const isUnreadInLane = (run: RunWatch, read: PaneRead | null): boolean => read?.read === "failed" && run.entry.waiting === true;

/** A `run` of the pool `context` whose pane shows the resume menu, as `dialogs` read it: answered, so the watch ends here for this pass, or left for a person with what was read. */
async function onMenu(context: PoolContext, run: RunWatch, dialogs: RunDialogs): Promise<RunDialogs | null> {
  dialogGone(context, run.entry);
  const answer = await answerResumeMenu(context, run.entry);
  return answer === "lane" && isStillRunning(context, run.entry.ticket.key) ? { ...dialogs, lane: true } : null;
}

/**
 * Declines the safety prompt `prompt` of `run` in the pool `context` ({@link declineSafetyPrompt}). The same command declined a moment ago, still on screen when a quick look reads it or after a quick look declined it, is left alone: it is not pressed
 * or counted again (HEY-281). True when the watch ends here.
 */
async function didDeclineOnce(context: PoolContext, run: RunWatch, prompt: PanePrompt): Promise<boolean> {
  if (prompt.kind === "safety" && wasJustDeclined(context, run, prompt.command)) return true;
  const declined = await declineSafetyPrompt(context, run.entry, { place: runPlace(context, run.entry), prompt, holdMessage: isPromptBehindWorking(context, run.name) });
  if (declined && run.quick) context.looks.declined.set(run.name, context.now());
  return declined;
}

/** Whether the prompt on `command`, on the pane of `run` in the pool `context`, was declined so lately that reading it again is the same dialog: by any watch when a quick look reads it, else by a quick look (HEY-281). */
function wasJustDeclined(context: PoolContext, run: RunWatch, command: string): boolean {
  const declined = context.store.get().entries.find((each) => each.ticket.key === run.entry.ticket.key)?.declined;
  if (declined?.command !== command) return false;
  return wasJustLooked(run.quick ? declined.at : context.looks.declined.get(run.name), context.now());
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
