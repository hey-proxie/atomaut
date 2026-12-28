/**
 * The one line the board sends a run to resume it, with what it says of the wait the run's `working` note names. PURE.
 */
import { type Entry, type ResumeNote } from "../queue/queue-entries-and-outcomes.ts";
import { subjectOf } from "../wait-on/wait-types.ts";

/** The one line the board sends a run a restart or an idle spell left at a prompt. One line, as the board's other prompts are: a new line typed into a pane would submit it early. */
export const RESUME_PROMPT = "The agents host, herdr or the board restarted while you were working, or you have been idle at a prompt, so your last command may have been interrupted. "
  + "Check your worktree (`git status`, `git log -3`) and your background jobs, re-run whatever was interrupted, re-check anything you were waiting on (a fleet job, a CI run, a pull request), "
  + "and carry on with your plan. Write your outcome as usual when you finish.";

/** The one line the board sends a new-ticket or publish run once it sits at its prompt after the resume menu (HEY-481). */
export const CARRY_ON_PROMPT = "You were resumed from a summary after a restart, so your last step may have been cut off. Check what you already did (tickets written, messages posted) before you do anything again, then finish and write your outcome.";

/** The first prompt of a new-ticket, check or publish run the board starts again because herdr restored its pane bare (HEY-514). */
export const STARTED_AGAIN_PROMPT = "You were started again after a restart, so your last step may have been cut off. Check what you already did (tickets written, messages posted) before you do anything again, then finish and write your outcome.";

/**
 * A time as the board's log and its stored reasons say it: `15:22Z`, UTC. PURE.
 * @param at The moment of the note.
 */
export const utcClock = (at: number): string => `${new Date(at).toISOString().slice(11, 16)}Z`;

/**
 * The resume prompt. A run whose background wait a restart ended (`resume.restart`) is told so ({@link wakeSentence}); else it is given the declared wait its `working` note names, so a restart sends it to check that
 * wait again before it declares it again. PURE.
 * @param entry The run's queue entry.
 * @param resume The note the resume records.
 */
export function resumePrompt(entry: Entry, resume?: ResumeNote): string {
  if (resume?.restart !== undefined) return `${RESUME_PROMPT} ${wakeSentence(entry, resume.restart)}`;
  const note = entry.working;
  const waits = note?.waits?.map(subjectOf).join(", ") ?? note?.waitingOn;
  return waits === undefined ? RESUME_PROMPT : `${RESUME_PROMPT} You declared a wait on: ${waits}. Check each again before you declare it again.`;
}

/**
 * What the resume prompt adds for a run whose background wait ended with `restart`, on one line.
 * @param entry The run's queue entry, whose note names the command.
 * @param restart Which restart ended it, and when the board read it.
 */
function wakeSentence(entry: Entry, restart: NonNullable<ResumeNote["restart"]>): string {
  const what = (entry.working?.waitingOn ?? entry.working?.reason ?? "").replaceAll(/\s+/g, " ").trim();
  const who = restart.by === "boot" ? "The host" : "herdr";
  return `${who} restarted at about ${utcClock(restart.at)}, and the background command you were waiting on (\`${what}\`) ended with it: nothing will wake you for it. `
    + "Start it again if you still need it, or finish and write your outcome.";
}
