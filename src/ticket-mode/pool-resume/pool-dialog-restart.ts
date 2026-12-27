// @ts-check
/**
 * One fresh agent in a fresh pane before a dialog the board cannot classify waits for a person (A11-496, F8 of `docs/human-waits.md`).
 *
 * A WORKER'S PANE STOPPED ON A DIALOG THAT IS NOT A START DIALOG, A SAFETY PROMPT OR A TRUST PROMPT PARKED THE RUN FOR A PERSON, although nothing on the escalation list was involved: a question menu the agent raised, a
 * dialog a new Claude Code shows, or a start dialog still standing after the board's `MAX_DIALOG_ANSWERS` answers (it reads as unrecognised once the start path stops answering it). Such a dialog now gets the run one
 * fresh agent, through A11-490's `freshAgentOnce`, which closes the pane's workspace and queues the run again with no session to resume, once per ticket. Its text is logged first, every time a run's pane shows it, so a
 * later classifier can learn it; the second time, the run waits for a person as before.
 *
 * A DIALOG THAT SAYS IT BLOCKS ITSELF IS WAITED OUT (HEY-471, `pool-dialog-self-block.ts`): until a minute after the time it names, it is neither restarted nor left for a person.
 *
 * NOTHING IS PRESSED IN THE DIALOG. A trust prompt is a person's call (`access`, A11-468 and A11-511) and a safety prompt has its own bound (`pool-decline.ts`): neither is restarted.
 *
 * SEEN ON TWO PASSES IN A ROW. Just after a start, the start path answers its dialogs one at a time (`settleStart`), and the watch that reads the same pane meanwhile finds the dialog still there and not its own to
 * answer. The agent is replaced only when the watch finds such a dialog in the same workspace on the pass before too, with no dialog answered or declined between: a dialog the start path is about to answer is gone
 * by then. Its first line is not compared, since a dialog with a clock or a counter in it would never match.
 */
import type { PoolContext } from "../pool/pool-context.types.ts";
import { forgetDeadline, isLeftToBlock } from "./pool-dialog-self-block.ts";
import { isFallbackLeft } from "../outside-calls/fallback-once.ts";
import { freshAgentOnce, isReplaceable } from "./pool-fresh-agent.ts";
import { log, runPlace } from "../pool/pool-state.ts";
import { type Entry, find } from "../queue/queue-entries-and-outcomes.ts";
import type { PanePrompt } from "../pane-screen/safety-prompt.types.ts";
import { redactForLog } from "../pane-screen/pane-redact.ts";
import type { Seen, UnrecognisedPrompt } from "./pool-dialog-restart.types.ts";

/** The site of this fallback in `Entry.fallbacks`. */
const SITE = "unknown-dialog";

const seenBy = new WeakMap<PoolContext, Seen>();

/**
 * Restart the agent of the running `entry` in a fresh pane, once per ticket, when its pane shows `prompt`, a dialog the board cannot classify, on this pass and the one before. The dialog's text is logged once per run
 * and dialog first, whether or not the agent is replaced. `context` is the pool's. True when the agent was replaced, or when this is the first pass that saw the dialog and the next one would replace it: the caller then
 * does not observe the run, so no person is asked meanwhile. True also while a dialog that blocks itself is left to do so. False otherwise, and the caller observes it as it did: Needs you, with the dialog's first line.
 */
export function restartOnDialog(context: PoolContext, entry: Entry, prompt: PanePrompt | null): boolean {
  if (prompt?.kind !== "unrecognised") {
    dialogGone(context, entry);
    return false;
  }
  logDialog(context, entry, prompt);
  const isAgain = isSeenAgain(context, entry);
  if (isLeftToBlock(context, entry, prompt)) return true;
  if (!isAgain) return canRestart(context, entry);
  return freshAgentOnce(context, entry, { site: SITE, why: `its pane stopped on a dialog the board cannot classify ("${prompt.firstLine}")` });
}

/**
 * What a quick look (HEY-281) does with the `prompt` on the pane of `entry`'s run: a dialog the board cannot classify is logged, and the answer is whether it is left to block itself or a pass of the pool `context` may still replace the agent. It counts no
 * sighting and replaces no agent, so the two sightings {@link restartOnDialog} wants are two passes.
 */
export function isHeldForPass(context: PoolContext, entry: Entry, prompt: PanePrompt | null): boolean {
  if (prompt?.kind !== "unrecognised") return false;
  logDialog(context, entry, prompt);
  return isLeftToBlock(context, entry, prompt) || canRestart(context, entry);
}

/** Records that the pane of `entry`'s run shows a dialog the board cannot classify on this pass of the pool `context`, and answers whether it showed one in the same workspace on the pass before. */
function isSeenAgain(context: PoolContext, entry: Entry): boolean {
  const { last } = seenOf(context);
  const { name } = runPlace(context, entry);
  const pane = entry.workspace ?? "";
  const isAgain = last.get(name) === pane;
  last.set(name, pane);
  return isAgain;
}

/** The pane of `entry`'s run showed no dialog the board cannot classify on this pass of the pool `context`, or one the board answered or declined: the next such dialog is seen afresh. */
export function dialogGone(context: PoolContext, entry: Entry): void {
  seenOf(context).last.delete(runPlace(context, entry).name);
  forgetDeadline(context, entry);
}

/**
 * Log the text of the dialog `prompt` that the pane of `entry`'s run shows, with private addresses and key files redacted, the first time the pool `context` sees it in this workspace.
 */
function logDialog(context: PoolContext, entry: Entry, prompt: UnrecognisedPrompt): void {
  const { logged } = seenOf(context);
  const dialog = `${runPlace(context, entry).name}@${entry.workspace ?? ""}#${prompt.firstLine}`;
  if (!logged.has(dialog)) log(`${entry.ticket.key}: its pane stopped on a dialog the board cannot classify: ${redactForLog(prompt.text)}`);
  logged.add(dialog);
}

/** Whether the run of `entry`, as the pool `context` holds it now, would get a fresh agent for the dialog on its next pass: then this pass does not mark it as waiting for a person. */
function canRestart(context: PoolContext, entry: Entry): boolean {
  const live = find(context.store.get(), entry.ticket.key);
  return live !== undefined && isReplaceable(live) && isFallbackLeft(live, SITE);
}

/** What the pool `context` remembers of the dialogs it read, made on first use. */
function seenOf(context: PoolContext): Seen {
  const held = seenBy.get(context) ?? { last: new Map<string, string>(), logged: new Set<string>() };
  seenBy.set(context, held);
  return held;
}
