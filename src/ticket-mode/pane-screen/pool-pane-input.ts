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
import { herdrReason, herdrRefusal } from "../../agents/herdr-agents.ts";
import { readDialogLines } from "../../sessions/pane-dialog-read.ts";
import type { DialogLines } from "../../sessions/pane-dialog-read.types.ts";
import { isParked } from "../board-view/pull-status-and-notes.ts";
import type { PaneKey } from "./pane-input-limits.ts";
import { instanceLeakPatterns, redactPane } from "./pane-redact.ts";
import { HERDR_CALL_MS } from "../pool/pool-herdr.ts";
import { readSafetyPrompt } from "./safety-prompt.ts";
import { noPaneWhy } from "./pool-pane-read.ts";
import { agentTargetAsync, idleCleared, readScreen, sendToAgentAsync } from "../pool-resume/pool-resume.ts";
import { log, runMembers, runPlace, updateEach } from "../pool/pool-state.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent } from "../queue/run-log.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { PaneInput, PaneTyped, Clean, Target, Picked, Typing, PaneRun, PaneTyping, ChoiceMatch, Refusal, Release } from "./pool-pane-input.types.ts";

/** How long the board waits after it typed before it reads the pane again: long enough for a dialog to go or an agent to start. */
const PANE_SETTLE_MS = 2000;

/** The panes each pool is typing into now. */
const typingInto = new WeakMap<PoolContext, Set<string>>();

/** Nothing was typed, or herdr did not take it: `status` is the route's (404 no run, 409 the run or its screen does not allow it, 502 herdr). */
export class PaneInputRefusal extends Error {
  readonly status: 404 | 409 | 502;
  constructor(status: 404 | 409 | 502, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * Type into the pane of a run, record it in the board's log and the run's log, and answer what was sent and the screen {@link PANE_SETTLE_MS} later. THROWS {@link PaneInputRefusal} for a ticket with no run,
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
 */
async function typeAs(context: PoolContext, { key, input, by }: Typing): Promise<PaneTyped> {
  const entry = runWithPane(context, key);
  return typeOn(context, { key, place: runPlace(context, entry), record: (typed) => record(context, entry, typed) }, { input, by });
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
  if (entry === undefined) throw new PaneInputRefusal(404, `${key} has no run on the board`);
  if (entry.workspace === undefined || !(entry.phase === "running" || isParked(entry))) throw new PaneInputRefusal(409, noPaneWhy(key, entry.phase, "to type into"));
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
    throw new PaneInputRefusal(502, clean(`herdr could not reach ${key}'s pane: ${herdrReason(error)}`));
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
  if (busy.has(target.pane)) throw new PaneInputRefusal(409, `${target.key}'s pane is being typed into by another call: read it with pane, then call again`);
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
 * Send the input, and say what was sent.
 *
 * @param target the pane
 * @param input what to type
 */
async function send(target: Target, input: PaneInput): Promise<string> {
  if (input.kind === "text") return sendText(target, input.text);
  if (input.kind === "keys") {
    await sendKeys(target, input.keys);
    return `keys ${input.keys.join(" ")}`;
  }
  const { choice, keys } = await choiceKeys(target, input.choice);
  await sendKeys(target, keys);
  return `choice "${choice}" (keys ${keys.join(" ")})`;
}

/**
 * Type a line and submit it, unless the pane shows a dialog, as either reader finds one: the dialog reader, or the safety prompt's, which also reads a prompt by its warning's text (HEY-427). herdr refuses a prompt to an agent it reads as blocked, so that refusal says what answers one too.
 *
 * @param target the pane
 * @param text the line
 */
async function sendText(target: Target, text: string): Promise<string> {
  refuseOnDialog(target, await screenBefore(target, "nothing was typed"));
  const refused = await sendToAgentAsync(target.ctx, target, text);
  if (refused === null) return `text "${text}"`;
  const onDialog = refused.includes("agent_blocked") ? "; it is on a dialog, which choice or keys answer" : "";
  throw new PaneInputRefusal(502, target.clean(`herdr did not take the text for ${target.key}'s pane: ${refused}${onDialog}`));
}

/**
 * THROW when `screen` shows a dialog, saying what answers it.
 *
 * @param target the pane
 * @param screen what it shows
 */
function refuseOnDialog(target: Target, screen: string): void {
  const dialog = readDialogLines(screen)?.dialog;
  if (dialog === undefined && readSafetyPrompt(screen) === null) return;
  const answer = dialog === undefined ? "read it with pane and answer it with keys" : `answer it with choice or keys. Its choices are ${quoted(dialog.choices)}`;
  throw new PaneInputRefusal(409, `${target.key}'s pane shows a dialog, whose selected choice a text's enter would press: ${answer}`);
}

/**
 * The screen a pane shows before something is typed that depends on it, redacted, so what is matched and quoted is what `pane` shows.
 *
 * @param target the pane
 * @param undone what is not done when herdr cannot read it
 */
async function screenBefore(target: Target, undone: string): Promise<string> {
  const screen = await readScreen(target.ctx, target);
  if (screen === null) throw new PaneInputRefusal(502, `herdr could not read ${target.key}'s pane, so ${undone}`);
  return target.clean(screen);
}

/**
 * Press keys in order, in one call of herdr's.
 *
 * @param target the pane
 * @param keys what to press, as herdr names each
 */
async function sendKeys(target: Target, keys: readonly PaneKey[]): Promise<void> {
  const { ctx, key, pane, clean } = target;
  try {
    await ctx.herdrCall(["--session", ctx.settings.herdrSession, "agent", "send-keys", pane, ...keys], HERDR_CALL_MS);
  } catch (error) {
    throw new PaneInputRefusal(502, clean(`herdr did not take the keys for ${key}'s pane: ${herdrRefusal(error)}`));
  }
}

/**
 * The choice of the dialog on a pane's screen that a person named, and the keys that pick it.
 *
 * @param target the pane
 * @param wanted the words the person gave
 */
async function choiceKeys(target: Target, wanted: string): Promise<Picked> {
  const found = pickChoice(await screenBefore(target, "no choice was made"), wanted);
  if ("refusal" in found) throw new PaneInputRefusal(409, target.clean(`${target.key}'s pane ${found.refusal}`));
  return found;
}

/**
 * The one choice of the dialog a screen shows that a person named, by its words or else by the number it is drawn with, and the keys that move the selector to it and press it; or why there is none. PURE.
 *
 * @param screen the pane's visible text
 * @param wanted the words, or the number, the person gave
 */
export function pickChoice(screen: string, wanted: string): Picked | Readonly<Refusal> {
  const read = readDialogLines(screen);
  if (read === null) return { refusal: "shows no dialog to choose from: read it with pane, and send text or keys" };
  const { choices } = read.dialog;
  const found = named(read, wanted);
  if (found.length !== 1) return { refusal: `has ${found.length === 0 ? "no choice" : `${found.length} choices`} matching "${wanted}": its dialog's choices are ${quoted(choices)}` };
  if (read.selected === null) return { refusal: `shows no selected choice, so the board cannot tell where to move from: send keys. Its dialog's choices are ${quoted(choices)}` };
  const moves = found[0] - read.selected;
  return { choice: choices[found[0]], keys: [...Array.from({ length: Math.abs(moves) }, () => moves > 0 ? "down" : "up"), "enter"] };
}

/**
 * The indices of the choices `wanted` names: by their words, else, on a numbered menu, the one drawn with that number. PURE.
 *
 * @param read the dialog as it was read
 * @param read.dialog the question and its choices
 * @param read.numbered whether the menu draws numbers
 * @param wanted the words, or the number, the person gave
 */
function named({ dialog, numbered }: DialogLines, wanted: string): number[] {
  const byWords = matching(dialog.choices, wanted);
  if (!numbered || byWords.length > 0 || !CHOICE_NUMBER.test(wanted.trim())) return byWords;
  const at = Number(wanted) - 1;
  return at >= 0 && at < dialog.choices.length ? [at] : [];
}

/** A choice given as the number a menu draws it with. */
const CHOICE_NUMBER = /^\d{1,2}$/;

/**
 * The indices of the choices that are the words given, else of those that begin with them, so "Yes" still names one beside "Yes, and don't ask again". Words inside a choice never name it: the wrong key would be
 * pressed. PURE.
 *
 * @param choices the dialog's choices
 * @param wanted the words the person gave
 */
function matching(choices: readonly string[], wanted: string): number[] {
  const asked = comparable(wanted);
  const where = (names: ChoiceMatch): number[] => choices.flatMap((choice, at) => (names(comparable(choice)) ? [at] : []));
  const exact = where((choice) => choice === asked);
  return exact.length > 0 ? exact : where((choice) => doesBeginWith(choice, asked));
}

/** `words` as a choice is compared: case ignored, runs of space as one. PURE. */
const comparable = (words: string): string => words.replaceAll(/\s+/g, " ").trim().toLowerCase();

/** Whether `choice` begins with the whole words `asked`: "no" begins "no, exit", and neither "nope" nor "yes, i know". PURE. */
const doesBeginWith = (choice: string, asked: string): boolean => choice.startsWith(asked) && !/^[\p{L}\p{N}]/u.test(choice.slice(asked.length));

/** The `choices` as a refusal lists them: each in quotes. PURE. */
const quoted = (choices: readonly string[]): string => choices.map((choice) => `"${choice}"`).join(", ");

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
