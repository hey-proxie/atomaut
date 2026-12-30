// @ts-check
import { herdrReason } from "../../agents/herdr-agents.ts";
import { isWaitingRefusal } from "../../herdr-agents/prompt-refusals.ts";
import { levelLine } from "../../lib/text/level-line.ts";
import { readSafetyPrompt } from "../pane-screen/safety-prompt.ts";
import { declineMessage } from "../pane-screen/safety-prompt/decline-message.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { HERDR_CALL_MS, herdrRefusal } from "../pool/pool-herdr.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import { log, runMembers, updateEach } from "../pool/pool-state.ts";
import { declinedPrompt, lostDecline, toldDeclined } from "../queue/queue-declined.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { DeclineMessageGiven, DeclineSafetyGiven, PaneRead, RetellGiven, SafetyPrompt } from "./pool-decline.types.ts";
import { agentTargetAsync } from "./pool-resume.ts";

/** The safety prompts the pool answers No to on one run. The next is left for a person, who sees its first line. */
export const MAX_SAFETY_DECLINES = 3;

/**
 * How long after a decline the agent is still told why, and an idle agent with no outcome is still not ended as `no-outcome`: herdr refuses a message while the agent reads
 * `blocked`, and the agent is not blocked once it has taken the Esc, so a message that stays refused this long is not coming.
 */
export const TELL_WINDOW_MS = 5 * 60_000;

/**
 * How a log line names the command of a safety prompt. PURE.
 * @param command the command, or an empty string when it is off the screen
 */
const commandNamed = (command: string): string => (command === "" ? "a command too long to show" : `\`${command}\``);

/**
 * Read the pane of the run's agent, saying which it was: a read herdr refused (with its reason), or a pane that was read (with its text and any dialog in it).
 * The start dialogs are answered first, by `didAnswerStartDialog`, so they are never read here as safety prompts.
 * @param context the pool
 * @param place where the run's files are
 */
export async function readPane(context: PoolContext, place: RunPlace): Promise<PaneRead> {
  const { herdrCall, settings } = context;
  try {
    const pane = await herdrCall(["--session", settings.herdrSession, "agent", "read", await agentTargetAsync(context, place), "--source", "visible"], HERDR_CALL_MS);
    return { read: "shown", pane, prompt: readSafetyPrompt(pane) };
  } catch (error) {
    return { read: "failed", why: herdrRefusal(error) };
  }
}

/**
 * A run is declined for while a person is not at its terminal and it has declines left. A talk session is never declined, since a person is at its terminal. PURE.
 * @param entry the run
 */
const canDecline = (entry: Entry): boolean => entry.talk !== true && (entry.declined?.count ?? 0) < MAX_SAFETY_DECLINES;

/**
 * Answer a safety prompt No on this run's agent, and record it on every member of the run. True when it did, so the run is not waiting on a person. A prompt the pool does not
 * recognise, one past the bound, one on a talk session, and an Esc herdr refuses, are all left alone (false).
 * Claude Code asks a person before some commands even with permissions bypassed, and nobody answers on an unattended run, so the pool answers No with Esc, the key the prompt names for its No choice, never Enter and never a digit.
 * A subagent's prompt is declined the same way, since Claude Code stops on it in the same pane and the one Esc denies that tool call.
 * Only ticket runs are declined (`watchRunning`), so writer and publish runs are left as they are.
 * The message of `holdMessage` is not sent here: herdr refuses a message to a blocked agent, but not to one it calls working (HEY-427), whose next prompt the message's enter would answer Yes. The decline stays
 * untold, and {@link retellDeclined} sends it once the pane shows no prompt.
 * @param context the pool
 * @param entry the run whose agent is declined
 * @param given the run's files and the safety prompt read from the pane
 * @param given.place where the run's files are
 * @param given.prompt the safety prompt read from the pane
 * @param given.holdMessage whether herdr calls the agent working, so the message waits for a later pass
 */
export async function declineSafetyPrompt(context: PoolContext, entry: Entry, given: DeclineSafetyGiven): Promise<boolean> {
  const { place, prompt, holdMessage = false } = given;
  if (prompt.kind !== "safety" || !canDecline(entry)) return false;
  const refusal = await sendEsc(context, place);
  if (refusal !== null) {
    log(`${entry.batch ?? entry.ticket.key}: its safety prompt on ${commandNamed(prompt.command)} could not be declined (${refusal})`);
    return false;
  }
  recordDecline(context, entry, prompt);
  if (!holdMessage) await tellDeclined(context, entry, place);
  return true;
}

/**
 * Press Esc on the run's agent: why herdr refused it, or null when it was sent.
 * @param context the pool
 * @param place where the run's files are
 */
async function sendEsc(context: PoolContext, place: RunPlace): Promise<string | null> {
  const { herdrCall, settings } = context;
  try {
    await herdrCall(["--session", settings.herdrSession, "agent", "send-keys", await agentTargetAsync(context, place), "esc"], HERDR_CALL_MS);
    return null;
  } catch (error) {
    return herdrRefusal(error);
  }
}

function recordDecline(context: PoolContext, entry: Entry, prompt: SafetyPrompt): void {
  const { now } = context;
  const { command, warning, agent } = prompt;
  const previous = latestOf(context, entry).declined;
  if (previous !== undefined && previous.command !== command) sayLostDecline(context, entry);
  updateEach(context, runMembers(context, entry), (queue, key) => declinedPrompt(queue, key, { prompt: { command, warning, ...(agent !== undefined && { agent }) }, now: now() }));
  log(`${entry.batch ?? entry.ticket.key}: declined a Claude Code safety prompt${agent === undefined ? "" : ` from the ${agent} subagent`} on \`${command}\`${warning === "" ? "" : ` ("${warning}")`}`);
}

/**
 * Whether the agent of this run has a decline it was not yet told about, inside the window it is still told in.
 * @param context the pool
 * @param entry the run
 */
export const isUntoldDecline = (context: PoolContext, entry: Entry): boolean =>
  entry.declined !== undefined && !entry.declined.told && context.now() - entry.declined.at < TELL_WINDOW_MS;

/** The run of `entry` as the queue of `context` holds it now: the entry a caller holds may predate what was recorded since. */
const latestOf = (context: PoolContext, entry: Entry): Entry => context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key) ?? entry;

/**
 * Log, once and as an error, the decline of a run's agent that it was never told of and now will not be (HEY-426): its window has ended. A run that has ended needs no explanation.
 * @param context the pool
 * @param entry the run
 */
export function reportLostDecline(context: PoolContext, entry: Entry): void {
  const current = latestOf(context, entry);
  if (current.phase === "running" && !isUntoldDecline(context, current)) sayLostDecline(context, current);
}

/** The error line of the decline on the run of `entry`, as `context` holds it, whose message is not sent: nothing for one the agent was told, or one already said. */
function sayLostDecline(context: PoolContext, entry: Entry): void {
  const { declined } = latestOf(context, entry);
  if (declined === undefined || declined.told || declined.lost === true) return;
  updateEach(context, runMembers(context, entry), lostDecline);
  log(levelLine(`${entry.batch ?? entry.ticket.key}: its agent was never told that its safety prompt on ${commandNamed(declined.command)} was declined, and is not told now`, "error"));
}

/**
 * Send the agent of a run its decline's message, once: which command was refused and why. A message herdr refuses leaves the decline untold, for the next pass that finds the
 * agent not blocked ({@link retellDeclined}). True when the message was sent.
 * It goes to the run's agent, the only one herdr can message, and names the subagent. The entry the caller holds may predate the decline it records, so the queue's is read.
 * @param context the pool
 * @param entry the run
 * @param place where the run's files are
 */
export async function tellDeclined(context: PoolContext, entry: Entry, place: RunPlace): Promise<boolean> {
  const current = latestOf(context, entry);
  if (!isUntoldDecline(context, current) || current.declined === undefined) return false;
  const sent = await sendDeclineMessage({ ctx: context, entry, place, declined: current.declined });
  if (!sent) return false;
  updateEach(context, runMembers(context, current), toldDeclined);
  return true;
}

async function sendDeclineMessage({ ctx: context, entry, place, declined }: DeclineMessageGiven): Promise<boolean> {
  const { herdrCall, settings } = context;
  try {
    await herdrCall(["--session", settings.herdrSession, "agent", "prompt", await agentTargetAsync(context, place), declineMessage(declined)], HERDR_CALL_MS, { resent: true });
    return true;
  } catch (error) {
    log(untoldLine(entry.batch ?? entry.ticket.key, error));
    return false;
  }
}

/** The log line of a decline's message to `who` that herdr refused with `error`: info, and worded as not yet told, where herdr only waits for the agent. */
function untoldLine(who: string, error: unknown): string {
  if (!isWaitingRefusal(error)) return `${who}: its agent could not be told its safety prompt was declined (${herdrRefusal(error)})`;
  return levelLine(`${who}: its agent was not yet told its safety prompt was declined (${herdrReason(error)}), and is told once it takes a message`, "info");
}

/**
 * The pass that finds a run's agent not blocked sends the message an earlier pass could not (herdr refuses a message to a blocked agent). True when it sent it: the status read
 * before the message is not the agent's answer to it, so that pass ends nothing.
 * @param context the pool
 * @param entry the run
 * @param given where the run's files are and the agent's status
 * @param given.place where the run's files are
 * @param given.seen the agent's status as the pass read it
 */
export async function retellDeclined(context: PoolContext, entry: Entry, given: RetellGiven): Promise<boolean> {
  return given.seen !== "blocked" && await tellDeclined(context, entry, given.place);
}
