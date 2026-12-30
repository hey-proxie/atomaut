// @ts-check
/** Whether a run a restart looks at is at a prompt to be resumed, or is left on its wait or its menu. */
import { readScreen } from "../agent-pane.ts";
import { outsideWaitAnswer } from "../outside-wait.ts";
import type { AtPrompt, PromptAtPr } from "../pool-resume.types.ts";
import { answeredResumeMenu } from "../resume-menu.ts";
import { isKeptWaiting } from "./run-waiting.ts";
import { isStillResumable } from "./send-resume.ts";

/** What the pane of an interrupted Claude Code session shows: `Interrupted · What should Claude do instead?`. */
const INTERRUPTED = "Interrupted";

/**
 * Whether the run of `entry` at `place`, seen as `seen` this pass, is at a prompt the restart resumes: one that sits (idle or done), or one whose pane says it was
 * interrupted. A working one, or one on a dialog, is not; one on the resume menu has it answered ({@link answeredResumeMenu}); an instance restart does not prompt a run kept waiting on its own wait, nor a boot or a herdr restart one waiting on something outside the host ({@link outsideWaitAnswer});
 * and a run that stopped being resumable while the screen was read is not prompted. An `unknown` agent, which herdr may not read for an interrupted session, is resumed when its pane says it was interrupted.
 * @param pr the pool, the restart, the run, its place and the status this pass read for it
 */
export async function atPrompt(pr: PromptAtPr): Promise<AtPrompt> {
  const { ctx: context, entry, place, seen } = pr;
  const isSitting = seen === "idle" || seen === "done";
  if (!isSitting && seen !== "unknown") return "not-yet";
  const screen = await readScreen(context, place);
  if (await answeredResumeMenu(context, entry, { screen, name: place.name })) return "menu";
  const isInterrupted = screen?.includes(INTERRUPTED) === true;
  if (!isSitting && !isInterrupted) return "not-yet";
  const left = isInterrupted ? null : await leftOnItsWait(pr, screen);
  if (left !== null) return left;
  return isStillResumable(context, entry) ? "prompt" : "not-yet";
}

/**
 * What the restart of `pr` answers for its run, at a prompt and not interrupted, when it leaves it unprompted, or null when it is to be prompted: nothing is typed yet on a run waiting for a person whose pane cannot be read, an instance's own start leaves a run kept waiting
 * ({@link isKeptWaiting}, over the `screen` already read), a boot or a herdr restart one waiting outside the host ({@link outsideWaitAnswer}).
 */
async function leftOnItsWait(pr: PromptAtPr, screen: string | null): Promise<"waits" | "not-yet" | null> {
  const { ctx: context, restart, entry } = pr;
  if (screen === null && entry.waiting === true) return "not-yet";
  if (restart === "instance") return await isKeptWaiting(context, entry, screen) ? "waits" : null;
  return outsideWaitAnswer(context, pr);
}
