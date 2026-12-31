// @ts-check
/**
 * A person's typing into a run's pane (HEY-5): a line of text, some keys, or one choice of the dialog it shows, recorded as it is sent.
 *
 * THE ONE WAY THE BOARD TYPES FOR A PERSON. On 2026-12-13 HEY-2's runs sat on Claude Code's "Bypass Permissions mode" dialog, then at an empty prompt, and the person's session could read both with `pane` and act on
 * neither but by `stop` and `retry`, which throws the run away. `atomaut mcp`'s `pane_input` comes here through the run's `input` action (`pane-input-route.ts`), which the ticket hook refuses to every run, as it
 * does every action of a queued run. `pool-pane-read.ts` stays read only.
 *
 * A CHOICE IS FOUND ON THE SCREEN, NOT COUNTED BY THE CALLER. The board reads the visible pane with its own dialog reader, finds the one choice the person named, and moves the selector from where it IS to there, so a
 * selector someone already moved in the terminal never turns "Yes" into "No". What cannot be told (no dialog, no one match, no selected choice) types nothing.
 *
 * A TEXT IS NEVER TYPED ONTO A DIALOG. Its enter would press the selected choice, and herdr does not report every dialog as blocked, so the board reads the screen first.
 *
 * REDACTED BEFORE IT LEAVES. What was typed, the screen after and the choices a refusal lists carry the instance's leak patterns' replacements, in the answer, the board's log and the run's log alike.
 */
import { herdrReason } from "../../agents/herdr-agents.ts";
import { isParked } from "../board-view/waits/crashed-blockers.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, runMembers, runPlace, updateEach } from "../pool/pool-state.ts";
import { agentTargetAsync, readScreen } from "../pool-resume/agent-pane.ts";
import { idleCleared } from "../pool-resume/pool-resume/idle-clock.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent } from "../queue/run-log.ts";
import { instanceLeakPatterns, redactPane } from "./pane-redact.ts";
import type { Clean, PaneInput, PaneRun, PaneTyped, PaneTyping, Release, SentLine, Target, Typing } from "./pool-pane-input.types.ts";
import { PaneInputRefusalError } from "./pool-pane-input/refusal.ts";
import { send } from "./pool-pane-input/send.ts";
import { noPaneWhy } from "./pool-pane-read.ts";

/** How long the board waits after it typed before it reads the pane again: long enough for a dialog to go or an agent to start. */
const PANE_SETTLE_MS = 2000;

/** The panes each pool is typing into now. */
const typingInto = new WeakMap<PoolContext, Set<string>>();

/**
 * Type into the pane of a run, record it in the board's log and the run's log, and answer what was sent and the screen {@link PANE_SETTLE_MS} later. THROWS {@link PaneInputRefusalError} for a ticket with no run,
 * a run that holds no workspace, a screen that does not allow the input, and an input herdr does not take.
 *
 * @param context the pool
 * @param key the run's ticket
 * @param input what to type
 */
export const typeIntoPane = (context: PoolContext, key: string, input: PaneInput): Promise<PaneTyped> => typeAs(context, { key, input, by: "person" });

/**
 * Type one line into the pane of a run on the board's own account (HEY-141), by the same path as a person's, and recorded as the board's. THROWS as {@link typeIntoPane} does.
 *
 * @param context the pool
 * @param key the run's ticket
 * @param text the line
 */
export const tellFromBoard = (context: PoolContext, key: string, text: string): Promise<PaneTyped> => typeAs(context, { key, input: { kind: "text", text }, by: "board" });

/**
 * {@link tellFromBoard} for a caller that saves what the run was told as soon as herdr took the line, before the wait to read the pane again (HEY-629). THROWS as {@link typeIntoPane} does.
 *
 * @param context the pool
 * @param key the run's ticket
 * @param line the line, and what is called once it was sent
 */
export const tellFromBoardAsSent = (context: PoolContext, key: string, line: SentLine): Promise<PaneTyped> => typeAs(context, { key, input: { kind: "text", text: line.text }, by: "board", onSent: line.onSent });

/**
 * Pick one choice of the dialog a run's pane shows on the board's own account (HEY-398), by the same path as a person's, and recorded as the board's. THROWS as {@link typeIntoPane} does.
 *
 * @param context the pool
 * @param key the run's ticket
 * @param choice the choice, by its words
 */
export const chooseFromBoard = (context: PoolContext, key: string, choice: string): Promise<PaneTyped> => typeAs(context, { key, input: { kind: "choice", choice }, by: "board" });

/**
 * Type the `input` of `by` into the pane of the run of `key` in the pool `ctx`, as {@link typeIntoPane} says.
 * @param context the pool context the run belongs to
 * @param typing the run's ticket, what to type, who types it, and `onSent`, called once it was sent and recorded
 */
async function typeAs(context: PoolContext, typing: Typing): Promise<PaneTyped> {
  const { key, input, by, onSent } = typing;
  const entry = runWithPane(context, key);
  const recorded = (typed: PaneTyping): void => {
    record(context, entry, typed);
    onSent?.();
  };
  return typeOn(context, { key, place: runPlace(context, entry), record: recorded }, { input, by });
}

/**
 * Pick one choice of the dialog on the pane of a run that has no queue entry, such as a new-ticket or publish run (HEY-481), on the board's own account. THROWS as {@link typeIntoPane} does for its screen and for herdr.
 *
 * @param context the pool
 * @param run the run's name in the log, its place, and what records the press
 * @param choice the choice, by its words
 */
export const chooseOnRunPane = (context: PoolContext, run: PaneRun, choice: string): Promise<PaneTyped> => typeOn(context, run, { input: { kind: "choice", choice }, by: "board" });

/** Claim the pane of `run` in the pool `context`, type the `typing` into it and read it again, as {@link typeIntoPane} says. */
async function typeOn(context: PoolContext, run: PaneRun, typing: Omit<Typing, "key">): Promise<PaneTyped> {
  const patterns = await instanceLeakPatterns();
  const target = await targetOf(context, run, (text) => redactPane(text, patterns).text);
  const release = claimPane(target);
  try {
    return await typeAndRead(run, target, typing);
  } finally {
    release();
  }
}

/**
 * The entry of a run that holds a workspace: running, or parked.
 *
 * @param context the pool
 * @param key the run's ticket
 */
function runWithPane(context: PoolContext, key: string): Entry {
  const entry = context.store.get().entries.find((each) => each.ticket.key === key);
  if (entry === undefined) throw new PaneInputRefusalError(404, `${key} has no run on the board`);
  if (entry.workspace === undefined || !(entry.phase === "running" || isParked(entry))) throw new PaneInputRefusalError(409, noPaneWhy(key, entry.phase, "to type into"));
  return entry;
}

/**
 * Where a run is typed into.
 *
 * @param context the pool
 * @param run the run's name and place
 * @param run.key its name in the log
 * @param run.place where it is
 * @param clean how text is redacted
 */
async function targetOf(context: PoolContext, { key, place }: PaneRun, clean: Clean): Promise<Target> {
  try {
    return { ctx: context, key, clean, name: place.name, pane: await agentTargetAsync(context, place) };
  } catch (error) {
    throw new PaneInputRefusalError(502, clean(`herdr could not reach ${key}'s pane: ${herdrReason(error)}`));
  }
}

/**
 * Take a pane for one typing, until its screen after is read, and answer what gives it back. A second typing meanwhile is refused: its choice would be counted from the screen as it was before the first one's keys showed.
 *
 * @param target the pane
 */
function claimPane(target: Target): Release {
  const busy = typingInto.get(target.ctx) ?? new Set<string>();
  typingInto.set(target.ctx, busy);
  if (busy.has(target.pane)) throw new PaneInputRefusalError(409, `${target.key}'s pane is being typed into by another call: read it with pane, then call again`);
  busy.add(target.pane);
  return () => { busy.delete(target.pane); };
}

/**
 * Send the input, record it, and answer what was sent and the screen {@link PANE_SETTLE_MS} later.
 *
 * @param run what records the typing
 * @param target its pane
 * @param typing what to type, and who types it
 */
async function typeAndRead(run: PaneRun, target: Target, typing: Omit<Typing, "key">): Promise<PaneTyped> {
  const { input, by } = typing;
  const { ctx, key, pane, clean } = target;
  const sent = clean(await send(target, input));
  log(`${by === "person" ? "operator" : "board"}: ${key} pane ${pane}: typed ${sent}`);
  run.record({ pane, sent, by, answersIdle: input.kind !== "keys" });
  await ctx.wait(PANE_SETTLE_MS);
  const screen = await readScreen(ctx, target);
  return { key, pane, sent, screen: screen === null ? null : clean(screen) };
}

/**
 * Record what was typed, on every ticket of the run, as a `pane-input` event in the run's log; the board log line is written for every run before it. A text or a choice answers an agent idle at its prompt, so its idle clock is
 * cleared and the idle watch does not also send its resume prompt. The run is read again, since herdr was asked without holding the loop and it may have ended meanwhile.
 *
 * @param context the pool
 * @param entry the run as it was typed into
 * @param typed the `pane` it went to, what was `sent`, `by` whom, and whether that `answersIdle`
 */
function record(context: PoolContext, entry: Entry, typed: Readonly<PaneTyping>): void {
  const { key } = entry.ticket;
  const { sent, by, answersIdle } = typed;
  const held = context.store.get().entries.find((each) => each.ticket.key === key);
  const at = context.now();
  const noted = (queue: Queue, member: string): Queue => logEvent(answersIdle ? idleCleared(queue, member) : queue, member, { at, body: { kind: "pane-input", by, sent } });
  updateEach(context, held === undefined ? [entry] : runMembers(context, held), noted);
}
