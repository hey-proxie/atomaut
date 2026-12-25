// @ts-check
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { declinedPrompt, toldDeclined } from "../queue/queue-declined.ts";
import { HERDR_CALL_MS, herdrRefusal } from "../pool/pool-herdr.ts";
import { log, runMembers, updateEach } from "../pool/pool-state.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import { agentTargetAsync } from "./pool-resume.ts";
import { declineMessage, readSafetyPrompt } from "../pane-screen/safety-prompt.ts";
import type { PanePrompt } from "../pane-screen/safety-prompt.types.ts";

/** The safety prompts the pool answers No to on one run. The next is left for a person, who sees its first line. */
export const MAX_SAFETY_DECLINES = 3;

/**
 * How long after a decline the agent is still told why, and an idle agent with no outcome is still not ended as `no-outcome`: herdr refuses a message while the agent reads
 * `blocked`, and the agent is not blocked once it has taken the Esc, so a message that stays refused this long is not coming.
 */
export const TELL_WINDOW_MS = 5 * 60_000;

/** What the board got from the pane of the run's agent: herdr's refusal, or the text it returned and the dialog the board read in it (null when it shows none it knows). */
export type PaneRead =
  | { read: "failed"; why: string }
  | { read: "shown"; pane: string; prompt: PanePrompt | null };

/**
 * Read the pane of the run's agent, saying which it was: a read herdr refused (with its reason), or a pane that was read (with its text and any dialog in it).
 * The start dialogs are answered first, by `answerStartDialog`, so they are never read here as safety prompts.
 * @param ctx the pool
 * @param place where the run's files are
 */
export async function readPane(ctx: PoolContext, place: RunPlace): Promise<PaneRead> {
  const { herdrCall, settings } = ctx;
  try {
    const pane = await herdrCall(["--session", settings.herdrSession, "agent", "read", await agentTargetAsync(ctx, place), "--source", "visible"], HERDR_CALL_MS);
    return { read: "shown", pane, prompt: readSafetyPrompt(pane) };
  } catch (err) {
    return { read: "failed", why: herdrRefusal(err) };
  }
}

/**
 * A run is declined for while a person is not at its terminal and it has declines left. A talk session is never declined, since a person is at its terminal. PURE.
 * @param entry the run
 */
const mayDecline = (entry: Entry): boolean => entry.talk !== true && (entry.declined?.count ?? 0) < MAX_SAFETY_DECLINES;

/**
 * Answer a safety prompt No on this run's agent, and record it on every member of the run. True when it did, so the run is not waiting on a person. A prompt the pool does not
 * recognise, one past the bound, one on a talk session, and an Esc herdr refuses, are all left alone (false).
 * Claude Code asks a person before some commands even with permissions bypassed, and nobody answers on an unattended run, so the pool answers No with Esc, the key the prompt names for its No choice, never Enter and never a digit.
 * A subagent's prompt is declined the same way, since Claude Code stops on it in the same pane and the one Esc denies that tool call.
 * Only ticket runs are watched (`watchRunning`), so writer and publish runs are left as they are.
 * @param ctx the pool
 * @param entry the run whose agent is declined
 * @param given the run's files and the safety prompt read from the pane
 * @param given.place where the run's files are
 * @param given.prompt the safety prompt read from the pane
 */
export async function declineSafetyPrompt(ctx: PoolContext, entry: Entry, given: { place: RunPlace; prompt: PanePrompt }): Promise<boolean> {
  const { place, prompt } = given;
  if (prompt.kind !== "safety" || !mayDecline(entry)) return false;
  const refusal = await sendEsc(ctx, place);
  if (refusal !== null) {
    log(`${entry.batch ?? entry.ticket.key}: its safety prompt on \`${prompt.command}\` could not be declined (${refusal})`);
    return false;
  }
  recordDecline(ctx, entry, prompt);
  await tellDeclined(ctx, entry, place);
  return true;
}

/**
 * Press Esc on the run's agent: why herdr refused it, or null when it was sent.
 * @param ctx the pool
 * @param place where the run's files are
 */
async function sendEsc(ctx: PoolContext, place: RunPlace): Promise<string | null> {
  const { herdrCall, settings } = ctx;
  try {
    await herdrCall(["--session", settings.herdrSession, "agent", "send-keys", await agentTargetAsync(ctx, place), "esc"], HERDR_CALL_MS);
    return null;
  } catch (err) {
    return herdrRefusal(err);
  }
}

function recordDecline(ctx: PoolContext, entry: Entry, prompt: Extract<PanePrompt, { kind: "safety" }>): void {
  const { now } = ctx;
  const { command, warning, agent } = prompt;
  updateEach(ctx, runMembers(ctx, entry), (queue, key) => declinedPrompt(queue, key, { prompt: { command, warning, ...(agent === undefined ? {} : { agent }) }, now: now() }));
  log(`${entry.batch ?? entry.ticket.key}: declined a Claude Code safety prompt${agent === undefined ? "" : ` from the ${agent} subagent`} on \`${command}\`${warning === "" ? "" : ` ("${warning}")`}`);
}

/**
 * Whether the agent of this run has a decline it was not yet told about, inside the window it is still told in.
 * @param ctx the pool
 * @param entry the run
 */
export const untoldDecline = (ctx: PoolContext, entry: Entry): boolean =>
  entry.declined !== undefined && !entry.declined.told && ctx.now() - entry.declined.at < TELL_WINDOW_MS;

/**
 * Did herdr refuse because the agent still reads `blocked`? It says `agent_blocked`, on stdout or stderr. PURE.
 * @param err what herdr threw
 */
const refusedAsBlocked = (err: unknown): boolean => ["stdout", "stderr", "message"].some((field) => String((err as Record<string, unknown> | null)?.[field] ?? "").includes("agent_blocked"));

/**
 * Send the agent of a run its decline's message, once: which command was refused and why. A message herdr refuses leaves the decline untold, for the next pass that finds the
 * agent not blocked ({@link retellDeclined}). True when the message was sent.
 * It goes to the run's agent, the only one herdr can message, and names the subagent. The entry the caller holds may predate the decline it records, so the queue's is read.
 * @param ctx the pool
 * @param entry the run
 * @param place where the run's files are
 */
export async function tellDeclined(ctx: PoolContext, entry: Entry, place: RunPlace): Promise<boolean> {
  const current = ctx.store.get().entries.find((e) => e.ticket.key === entry.ticket.key) ?? entry;
  if (!untoldDecline(ctx, current) || current.declined === undefined) return false;
  const sent = await sendDeclineMessage({ ctx, entry, place, declined: current.declined });
  if (!sent) return false;
  updateEach(ctx, runMembers(ctx, current), toldDeclined);
  return true;
}

async function sendDeclineMessage({ ctx, entry, place, declined }: { ctx: PoolContext; entry: Entry; place: RunPlace; declined: NonNullable<Entry["declined"]> }): Promise<boolean> {
  const { herdrCall, settings } = ctx;
  try {
    await herdrCall(["--session", settings.herdrSession, "agent", "prompt", await agentTargetAsync(ctx, place), declineMessage(declined)], HERDR_CALL_MS);
    return true;
  } catch (err) {
    if (!refusedAsBlocked(err)) log(`${entry.batch ?? entry.ticket.key}: its agent could not be told its safety prompt was declined (${herdrRefusal(err)})`);
    return false;
  }
}

/**
 * The pass that finds a run's agent not blocked sends the message an earlier pass could not (herdr refuses a message to a blocked agent). True when it sent it: the status read
 * before the message is not the agent's answer to it, so that pass ends nothing.
 * @param ctx the pool
 * @param entry the run
 * @param given where the run's files are and the agent's status
 * @param given.place where the run's files are
 * @param given.seen the agent's status as the pass read it
 */
export async function retellDeclined(ctx: PoolContext, entry: Entry, given: { place: RunPlace; seen: string }): Promise<boolean> {
  return given.seen !== "blocked" && await tellDeclined(ctx, entry, given.place);
}
