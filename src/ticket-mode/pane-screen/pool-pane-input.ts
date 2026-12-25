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
import { isParked } from "../board-view/pull-status-and-notes.ts";
import type { PaneKey } from "./pane-input-limits.ts";
import { instanceLeakPatterns, redactPane } from "./pane-redact.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { HERDR_CALL_MS } from "../pool/pool-herdr.ts";
import { noPaneWhy } from "./pool-pane-read.ts";
import { agentTargetAsync, idleCleared, readScreen, sendToAgentAsync } from "../pool-resume/pool-resume.ts";
import { log, runMembers, runPlace, updateEach } from "../pool/pool-state.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent } from "../queue/run-log.ts";

/** How long the board waits after it typed before it reads the pane again: long enough for a dialog to go or an agent to start. */
const PANE_SETTLE_MS = 2000;

/** The panes each pool is typing into now. */
const typingInto = new WeakMap<PoolContext, Set<string>>();

/** What a person types: one line of text, which is submitted; keys; or one choice of the dialog the pane shows, by its words. */
export type PaneInput =
  | Readonly<{ kind: "text"; text: string }>
  | Readonly<{ kind: "keys"; keys: readonly PaneKey[] }>
  | Readonly<{ kind: "choice"; choice: string }>;

/** What was typed into a run's pane: the pane, what was sent in words, and the screen after (null when herdr could not read it), both redacted. */
export type PaneTyped = Readonly<{ key: string; pane: string; sent: string; screen: string | null }>;

/** Nothing was typed, or herdr did not take it: `status` is the route's (404 no run, 409 the run or its screen does not allow it, 502 herdr). */
export class PaneInputRefusal extends Error {
  readonly status: 404 | 409 | 502;
  constructor(status: 404 | 409 | 502, message: string) {
    super(message);
    this.status = status;
  }
}

type Clean = (text: string) => string;

/** A run's pane as it is about to be typed into: the pool, the run's ticket and agent, its pane, and how text is redacted before it leaves. */
type Target = Readonly<{ ctx: PoolContext; key: string; name: string; pane: string; clean: Clean }>;

/** The choice of a dialog a person named, in the screen's words, and the keys that pick it. */
type Picked = Readonly<{ choice: string; keys: PaneKey[] }>;

/**
 * Type into the pane of a run, record it in the board's log and the run's log, and answer what was sent and the screen {@link PANE_SETTLE_MS} later. THROWS {@link PaneInputRefusal} for a ticket with no run,
 * a run that holds no workspace, a screen that does not allow the input, and an input herdr does not take.
 *
 * @param ctx the pool
 * @param key the run's ticket
 * @param input what to type
 */
export const typeIntoPane = (ctx: PoolContext, key: string, input: PaneInput): Promise<PaneTyped> => typeAs(ctx, { key, input, by: "person" });

/**
 * Type one line into the pane of a run on the board's own account (HEY-141), by the same path as a person's, and recorded as the board's. THROWS as {@link typeIntoPane} does.
 *
 * @param ctx the pool
 * @param key the run's ticket
 * @param text the line
 */
export const tellFromBoard = (ctx: PoolContext, key: string, text: string): Promise<PaneTyped> => typeAs(ctx, { key, input: { kind: "text", text }, by: "board" });

/**
 * Pick one choice of the dialog a run's pane shows on the board's own account (HEY-398), by the same path as a person's, and recorded as the board's. THROWS as {@link typeIntoPane} does.
 *
 * @param ctx the pool
 * @param key the run's ticket
 * @param choice the choice, by its words
 */
export const chooseFromBoard = (ctx: PoolContext, key: string, choice: string): Promise<PaneTyped> => typeAs(ctx, { key, input: { kind: "choice", choice }, by: "board" });

/** Who typed: a person through `pane_input`, or the board itself. */
type Typer = "person" | "board";

/** One typing: the run, what is typed, and who typed it. */
type Typing = Readonly<{ key: string; input: PaneInput; by: Typer }>;

/** Type the `input` of `by` into the pane of the run of `key` in the pool `ctx`, as {@link typeIntoPane} says. */
async function typeAs(ctx: PoolContext, { key, input, by }: Typing): Promise<PaneTyped> {
  const entry = runWithPane(ctx, key);
  const patterns = await instanceLeakPatterns();
  const target = await targetOf(ctx, entry, (text) => redactPane(text, patterns).text);
  const release = claimPane(target);
  try {
    return await typeAndRead(entry, target, { input, by });
  } finally {
    release();
  }
}

/**
 * The entry of a run that holds a workspace: running, or parked.
 *
 * @param ctx the pool
 * @param key the run's ticket
 */
function runWithPane(ctx: PoolContext, key: string): Entry {
  const entry = ctx.store.get().entries.find((each) => each.ticket.key === key);
  if (entry === undefined) throw new PaneInputRefusal(404, `${key} has no run on the board`);
  if (entry.workspace === undefined || !(entry.phase === "running" || isParked(entry))) throw new PaneInputRefusal(409, noPaneWhy(key, entry.phase, "to type into"));
  return entry;
}

/**
 * Where a run is typed into.
 *
 * @param ctx the pool
 * @param entry the run
 * @param clean how text is redacted
 */
async function targetOf(ctx: PoolContext, entry: Entry, clean: Clean): Promise<Target> {
  const { key } = entry.ticket;
  const place = runPlace(ctx, entry);
  try {
    return { ctx, key, clean, name: place.name, pane: await agentTargetAsync(ctx, place) };
  } catch (err) {
    throw new PaneInputRefusal(502, clean(`herdr could not reach ${key}'s pane: ${herdrReason(err)}`));
  }
}

/**
 * Take a pane for one typing, until its screen after is read, and answer what gives it back. A second typing meanwhile is refused: its choice would be counted from the screen as it was before the first one's keys showed.
 *
 * @param target the pane
 */
function claimPane(target: Target): () => void {
  const busy = typingInto.get(target.ctx) ?? new Set<string>();
  typingInto.set(target.ctx, busy);
  if (busy.has(target.pane)) throw new PaneInputRefusal(409, `${target.key}'s pane is being typed into by another call: read it with pane, then call again`);
  busy.add(target.pane);
  return () => { busy.delete(target.pane); };
}

/**
 * Send the input, record it, and answer what was sent and the screen {@link PANE_SETTLE_MS} later.
 *
 * @param entry the run
 * @param target its pane
 * @param typing what to type, and who types it
 */
async function typeAndRead(entry: Entry, target: Target, typing: Omit<Typing, "key">): Promise<PaneTyped> {
  const { input, by } = typing;
  const { ctx, key, pane, clean } = target;
  const sent = clean(await send(target, input));
  record(ctx, entry, { pane, sent, by, answersIdle: input.kind !== "keys" });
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
 * Type a line and submit it, unless the pane shows a dialog. herdr refuses a prompt to an agent it reads as blocked, so that refusal says what answers one too.
 *
 * @param target the pane
 * @param text the line
 */
async function sendText(target: Target, text: string): Promise<string> {
  const shown = readDialogLines(await screenBefore(target, "nothing was typed"))?.dialog;
  if (shown !== undefined) throw new PaneInputRefusal(409, `${target.key}'s pane shows a dialog, whose selected choice a text's enter would press: answer it with choice or keys. Its choices are ${quoted(shown.choices)}`);
  const refused = await sendToAgentAsync(target.ctx, target, text);
  if (refused === null) return `text "${text}"`;
  const onDialog = refused.includes("agent_blocked") ? "; it is on a dialog, which choice or keys answer" : "";
  throw new PaneInputRefusal(502, target.clean(`herdr did not take the text for ${target.key}'s pane: ${refused}${onDialog}`));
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
  } catch (err) {
    throw new PaneInputRefusal(502, clean(`herdr did not take the keys for ${key}'s pane: ${herdrRefusal(err)}`));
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
 * The one choice of the dialog a screen shows that a person named, and the keys that move the selector to it and press it; or why there is none. PURE.
 *
 * @param screen the pane's visible text
 * @param wanted the words the person gave
 */
export function pickChoice(screen: string, wanted: string): Picked | Readonly<{ refusal: string }> {
  const read = readDialogLines(screen);
  if (read === null) return { refusal: "shows no dialog to choose from: read it with pane, and send text or keys" };
  const { choices } = read.dialog;
  const found = matching(choices, wanted);
  if (found.length !== 1) return { refusal: `has ${found.length === 0 ? "no choice" : `${found.length} choices`} matching "${wanted}": its dialog's choices are ${quoted(choices)}` };
  if (read.selected === null) return { refusal: `shows no selected choice, so the board cannot tell where to move from: send keys. Its dialog's choices are ${quoted(choices)}` };
  const moves = found[0] - read.selected;
  return { choice: choices[found[0]], keys: [...Array.from({ length: Math.abs(moves) }, () => moves > 0 ? "down" : "up"), "enter"] };
}

/**
 * The indices of the choices that are the words given, else of those that begin with them, so "Yes" still names one beside "Yes, and don't ask again". Words inside a choice never name it: the wrong key would be
 * pressed. PURE.
 *
 * @param choices the dialog's choices
 * @param wanted the words the person gave
 */
function matching(choices: readonly string[], wanted: string): number[] {
  const asked = comparable(wanted);
  const where = (names: (choice: string) => boolean): number[] => choices.flatMap((choice, at) => (names(comparable(choice)) ? [at] : []));
  const exact = where((choice) => choice === asked);
  return exact.length > 0 ? exact : where((choice) => beginsWith(choice, asked));
}

/** `words` as a choice is compared: case ignored, runs of space as one. PURE. */
const comparable = (words: string): string => words.replace(/\s+/g, " ").trim().toLowerCase();

/** Whether `choice` begins with the whole words `asked`: "no" begins "no, exit", and neither "nope" nor "yes, i know". PURE. */
const beginsWith = (choice: string, asked: string): boolean => choice.startsWith(asked) && !/^[\p{L}\p{N}]/u.test(choice.slice(asked.length));

/** The `choices` as a refusal lists them: each in quotes. PURE. */
const quoted = (choices: readonly string[]): string => choices.map((choice) => `"${choice}"`).join(", ");

/**
 * Record what was typed, on every ticket of the run: a board log line, which `board_log` reads as `operator` when a person typed, and a `pane-input` event in the run's log. A text or a choice answers an agent idle at its prompt, so its idle clock is
 * cleared and the idle watch does not also send its resume prompt. The run is read again, since herdr was asked without holding the loop and it may have ended meanwhile.
 *
 * @param ctx the pool
 * @param entry the run as it was typed into
 * @param typed the `pane` it went to, what was `sent`, `by` whom, and whether that `answersIdle`
 */
function record(ctx: PoolContext, entry: Entry, typed: Readonly<{ pane: string; sent: string; by: Typer; answersIdle: boolean }>): void {
  const { key } = entry.ticket;
  const { pane, sent, by, answersIdle } = typed;
  log(`${by === "person" ? "operator" : "board"}: ${key} pane ${pane}: typed ${sent}`);
  const held = ctx.store.get().entries.find((each) => each.ticket.key === key);
  const at = ctx.now();
  const noted = (queue: Queue, member: string): Queue => logEvent(answersIdle ? idleCleared(queue, member) : queue, member, { at, body: { kind: "pane-input", by, sent } });
  updateEach(ctx, held === undefined ? [entry] : runMembers(ctx, held), noted);
}
